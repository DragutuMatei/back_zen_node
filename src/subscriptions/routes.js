/**
 * Rutele pentru validarea abonamentelor pe server.
 *
 *  POST /webhooks/apple        - App Store Server Notifications V2 (semnat de Apple)
 *  POST /webhooks/google       - Real-time Developer Notifications (prin Pub/Sub)
 *  POST /subscription/link     - aplicatia raporteaza o cumparare (autentificat)
 *  GET  /subscription/status   - aplicatia cere starea reala (autentificat)
 *
 * Webhook-urile nu sunt autentificate cu tokenul utilizatorului: ele vin de la
 * Apple si Google. De aceea fiecare isi verifica propria dovada de origine
 * (semnatura JWS, respectiv token OIDC) inainte de a atinge baza de date.
 */
import admin from "firebase-admin";
import { adminDb, USERS, STORE_EVENTS } from "./admin_db.js";
import {
  applyEntitlement,
  linkPurchase,
  resolveUser,
  claimEvent,
} from "./entitlement.js";
import * as apple from "./apple.js";
import * as googlePlay from "./google.js";

/** Noteaza o notificare pe care nu am putut-o atribui niciunui cont. */
async function recordOrphan(platform, key, details) {
  try {
    await adminDb()
      .collection(STORE_EVENTS)
      .doc(`orphan_${platform}_${key}`)
      .set(
        {
          platform,
          key,
          ...details,
          seenAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  } catch (err) {
    console.error("[subscriptions] nu am putut nota notificarea orfana:", err?.message);
  }
}

// ---------------------------------------------------------------- Apple

export async function appleWebhook(req, res) {
  const signedPayload = req.body?.signedPayload;

  let notification;
  try {
    notification = await apple.verifyNotification(signedPayload);
  } catch (err) {
    // Semnatura invalida sau bundleId strain: nu atingem nimic.
    console.error("[apple] notificare respinsa:", err?.message || err);
    return res.status(401).json({ ok: false, error: "Semnatura invalida" });
  }

  try {
    const { transaction, renewal, environment } =
      await apple.decodeNotificationData(notification);
    const info = apple.interpret(notification, transaction, renewal);

    const fresh = await claimEvent(notification.notificationUUID, {
      platform: "ios",
      type: info.reason,
      environment,
    });
    if (!fresh) {
      return res.status(200).json({ ok: true, duplicate: true });
    }

    if (!info.originalTransactionId) {
      await recordOrphan("ios", notification.notificationUUID || "necunoscut", {
        reason: info.reason,
        note: "notificare fara originalTransactionId",
      });
      return res.status(200).json({ ok: true, unlinked: true });
    }

    // Cine e utilizatorul: intai legatura inregistrata de aplicatie, apoi
    // identificatorul de cont trimis la cumparare, daca exista.
    let userDocId = await resolveUser("ios", info.originalTransactionId);
    if (!userDocId && info.appAccountToken) {
      userDocId = await resolveUser("ios", info.appAccountToken);
    }

    if (!userDocId) {
      // Cumparare care nu e (inca) legata de un cont. O pastram: cand
      // aplicatia va raporta achizitia, reconcilierea se face automat.
      await recordOrphan("ios", info.originalTransactionId, {
        reason: info.reason,
        productId: info.productId,
        expiresAtMs: info.expiresAtMs,
        active: info.active,
      });
      return res.status(200).json({ ok: true, unlinked: true });
    }

    await applyEntitlement({
      userDocId,
      platform: "ios",
      productId: info.productId,
      active: info.active,
      expiresAtMs: info.expiresAtMs,
      autoRenewing: info.autoRenewing,
      environment,
      source: "apple_webhook",
      originalKey: info.originalTransactionId,
      reason: info.reason,
      eventTimeMs: info.eventTimeMs,
    });

    return res.status(200).json({ ok: true });
  } catch (err) {
    // Eroare la noi: raspundem 500, Apple va reincerca.
    console.error("[apple] procesare esuata:", err?.message || err);
    return res.status(500).json({ ok: false });
  }
}

// --------------------------------------------------------------- Google

export async function googleWebhook(req, res) {
  try {
    await googlePlay.assertPubSubRequest(req);
  } catch (err) {
    console.error("[google] cerere respinsa:", err?.message || err);
    return res.status(401).json({ ok: false, error: "Origine neverificata" });
  }

  let envelope;
  try {
    envelope = googlePlay.decodeEnvelope(req.body);
  } catch (err) {
    // Mesaj malformat: il confirmam ca sa nu fie reincercat la nesfarsit.
    console.error("[google] mesaj malformat:", err?.message || err);
    return res.status(204).end();
  }

  const sub = envelope.notification?.subscriptionNotification;
  if (!sub) {
    // Notificare de test sau despre alt tip de produs.
    return res.status(204).end();
  }

  try {
    const fresh = await claimEvent(envelope.messageId, {
      platform: "android",
      type: String(sub.notificationType),
    });
    if (!fresh) return res.status(204).end();

    // Nu avem incredere in continutul notificarii: cerem starea de la Google.
    const state = await googlePlay.fetchSubscriptionState(sub.purchaseToken);

    let userDocId = await resolveUser("android", sub.purchaseToken);
    if (!userDocId && state.obfuscatedAccountId) {
      userDocId = await resolveUser("android", state.obfuscatedAccountId);
    }

    if (!userDocId) {
      await recordOrphan("android", sub.purchaseToken, {
        productId: state.productId,
        state: state.state,
        active: state.active,
      });
      return res.status(204).end();
    }

    await applyEntitlement({
      userDocId,
      platform: "android",
      productId: state.productId || sub.subscriptionId,
      active: state.active,
      expiresAtMs: state.expiresAtMs,
      autoRenewing: state.autoRenewing,
      environment: state.environment,
      source: "google_rtdn",
      originalKey: sub.purchaseToken,
      reason: `notificationType:${sub.notificationType} state:${state.state}`,
      eventTimeMs: envelope.notification?.eventTimeMillis
        ? Number(envelope.notification.eventTimeMillis)
        : Date.now(),
    });

    return res.status(204).end();
  } catch (err) {
    // 500 => Pub/Sub reincearca mai tarziu.
    console.error("[google] procesare esuata:", err?.message || err);
    return res.status(500).json({ ok: false });
  }
}

// ------------------------------------------------- Rute pentru aplicatie

/**
 * Aplicatia raporteaza o cumparare proaspata. Legam tranzactia de contul
 * autentificat si scriem imediat starea, fara sa asteptam webhook-ul.
 */
export async function linkSubscription(req, res) {
  const userDocId = req.auth.userDocId;
  const platform = String(req.body?.platform || "").toLowerCase();

  try {
    if (platform === "ios") {
      const receiptData = req.body?.receiptData;
      if (!receiptData) {
        return res
          .status(400)
          .json({ ok: false, error: "receiptData lipseste" });
      }

      const info = await apple.verifyReceipt(receiptData);
      if (!info.originalTransactionId) {
        return res
          .status(400)
          .json({ ok: false, error: "Bonul nu contine nicio tranzactie" });
      }

      await linkPurchase({
        platform: "ios",
        rawId: info.originalTransactionId,
        userDocId,
        productId: info.productId,
      });

      await applyEntitlement({
        userDocId,
        platform: "ios",
        productId: info.productId,
        active: info.active,
        expiresAtMs: info.expiresAtMs,
        environment: info.environment,
        source: "app_link_ios",
        originalKey: info.originalTransactionId,
        reason: "raportat de aplicatie",
      });

      return res.status(200).json({ ok: true, active: info.active });
    }

    if (platform === "android") {
      const purchaseToken = req.body?.purchaseToken;
      const productId = req.body?.productId || null;
      if (!purchaseToken) {
        return res
          .status(400)
          .json({ ok: false, error: "purchaseToken lipseste" });
      }

      const state = await googlePlay.fetchSubscriptionState(purchaseToken);

      await linkPurchase({
        platform: "android",
        rawId: purchaseToken,
        userDocId,
        productId: state.productId || productId,
      });

      if (state.acknowledged === "ACKNOWLEDGEMENT_STATE_PENDING") {
        await googlePlay.acknowledge(state.productId || productId, purchaseToken);
      }

      await applyEntitlement({
        userDocId,
        platform: "android",
        productId: state.productId || productId,
        active: state.active,
        expiresAtMs: state.expiresAtMs,
        autoRenewing: state.autoRenewing,
        environment: state.environment,
        source: "app_link_android",
        originalKey: purchaseToken,
        reason: `state:${state.state}`,
      });

      return res.status(200).json({ ok: true, active: state.active });
    }

    return res.status(400).json({ ok: false, error: "Platforma necunoscuta" });
  } catch (err) {
    console.error("[subscriptions] legarea cumpararii a esuat:", err?.message || err);
    return res
      .status(502)
      .json({ ok: false, error: "Magazinul nu a putut fi interogat" });
  }
}

/** Starea abonamentului, asa cum o stie serverul. */
export async function subscriptionStatus(req, res) {
  try {
    const snap = await adminDb()
      .collection(USERS)
      .doc(req.auth.userDocId)
      .get();

    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: "Cont inexistent" });
    }

    const data = snap.data() || {};
    const ent = data.entitlement || null;

    return res.status(200).json({
      ok: true,
      active: data.abonament === "subscribed-old-user",
      manualGrant: data.manual_grant === true,
      entitlement: ent
        ? {
            active: ent.active,
            platform: ent.platform,
            productId: ent.productId,
            expiresAtMs: ent.expiresAtMs,
            autoRenewing: ent.autoRenewing,
            environment: ent.environment,
            source: ent.source,
          }
        : null,
    });
  } catch (err) {
    console.error("[subscriptions] citirea starii a esuat:", err?.message || err);
    return res.status(500).json({ ok: false, error: "Eroare interna" });
  }
}
