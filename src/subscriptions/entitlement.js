/**
 * Sursa unica de adevar pentru "cine are abonament".
 *
 * Totul trece pe aici: webhook Apple, webhook Google, verificarea la cerere si
 * acordarile manuale. Nimeni altcineva nu are voie sa scrie campul `abonament`.
 *
 * Model de date, pe documentul din `users`:
 *   abonament      - pastrat pentru compatibilitate cu aplicatia deja instalata
 *   manual_grant   - acordare manuala; nu se revoca niciodata automat
 *   entitlement    - starea reala, detaliata, scrisa doar de server
 */
import crypto from "crypto";
import admin from "firebase-admin";
import { adminDb, USERS, PURCHASE_LINKS, STORE_EVENTS } from "./admin_db.js";

/** Valoarea pe care aplicatia o interpreteaza ca "are premium". */
export const ACTIVE_VALUE = "subscribed-old-user";
export const INACTIVE_VALUE = "";

/** Cheie stabila si sigura ca id de document pentru o tranzactie din magazin. */
export function purchaseKey(platform, rawId) {
  const digest = crypto
    .createHash("sha256")
    .update(String(rawId))
    .digest("hex");
  return `${platform}_${digest}`;
}

/**
 * Leaga o tranzactie din magazin de un utilizator.
 * Apelata de aplicatie (autentificat) dupa o cumparare, si de webhook-uri
 * atunci cand magazinul ne da identificatorul de cont.
 */
export async function linkPurchase({
  platform,
  rawId,
  userDocId,
  productId = null,
}) {
  if (!platform || !rawId || !userDocId) {
    throw new Error("linkPurchase: platform, rawId si userDocId sunt obligatorii");
  }

  const db = adminDb();
  const key = purchaseKey(platform, rawId);
  const ref = db.collection(PURCHASE_LINKS).doc(key);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const previousUser = snap.exists ? snap.data().userDocId : null;

    // O cumparare deblocheaza un singur cont. Daca e raportata de pe altul, se
    // muta acolo; altfel acelasi bon ar da premium oricator conturi.
    if (previousUser && previousUser !== userDocId) {
      const oldRef = db.collection(USERS).doc(previousUser);
      const old = await tx.get(oldRef);
      if (old.exists && old.data().entitlement?.originalKey === key) {
        tx.update(oldRef, {
          entitlement: admin.firestore.FieldValue.delete(),
          abonament: manualGrantActive(old.data()) ? ACTIVE_VALUE : INACTIVE_VALUE,
        });
      }
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.set(
      ref,
      {
        platform,
        userDocId,
        productId,
        // Necesar ca sa putem intreba din nou Google la reinnoire. Colectia e
        // accesibila doar serverului.
        ...(platform === "android" ? { purchaseToken: rawId } : {}),
        updatedAt: now,
        ...(snap.exists ? {} : { createdAt: now }),
      },
      { merge: true }
    );
  });

  return key;
}

/** Acordare manuala inca valabila (cu sau fara data de sfarsit). */
export function manualGrantActive(data) {
  if (data?.manual_grant !== true) return false;
  if (!data.manual_grant_until) return true;
  const until = Date.parse(data.manual_grant_until);
  return Number.isNaN(until) || until > Date.now();
}

/** Abonament confirmat de magazin si inca in perioada platita. */
export function storeEntitlementActive(data) {
  const e = data?.entitlement;
  return Boolean(e?.active && e.expiresAtMs && e.expiresAtMs > Date.now());
}

/** Exista un cont cu acest id? (id-ul trimis magazinului la cumparare) */
export async function userExists(userDocId) {
  if (!userDocId || String(userDocId).includes("/")) return false;
  return (await adminDb().collection(USERS).doc(String(userDocId)).get()).exists;
}

/** Tokenul Google al unei cumparari legate, pentru reverificare. */
export async function purchaseTokenFor(key) {
  if (!key) return null;
  const snap = await adminDb().collection(PURCHASE_LINKS).doc(key).get();
  return snap.exists ? snap.data().purchaseToken || null : null;
}

/** Gaseste utilizatorul caruia ii apartine o tranzactie. */
export async function resolveUser(platform, rawId) {
  const db = adminDb();
  const snap = await db
    .collection(PURCHASE_LINKS)
    .doc(purchaseKey(platform, rawId))
    .get();
  return snap.exists ? snap.data().userDocId : null;
}

/** Cauta documentul unui utilizator dupa email (cheia dintre Auth si Firestore). */
export async function userDocIdByEmail(email) {
  if (!email) return null;
  const db = adminDb();
  const snap = await db
    .collection(USERS)
    .where("email", "==", email)
    .limit(1)
    .get();
  return snap.empty ? null : snap.docs[0].id;
}

/**
 * Nu proceseaza de doua ori acelasi eveniment.
 * Returneaza true daca evenimentul e nou si trebuie tratat.
 */
export async function claimEvent(eventId, payloadSummary) {
  if (!eventId) return true; // fara id nu putem deduplica; tratam oricum
  const db = adminDb();
  const ref = db.collection(STORE_EVENTS).doc(String(eventId));

  try {
    await ref.create({
      ...payloadSummary,
      receivedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return true;
  } catch (err) {
    if (err && err.code === 6) return false; // ALREADY_EXISTS
    throw err;
  }
}

/** Elibereaza un eveniment a carui procesare a esuat, ca reincercarea sa conteze. */
export async function releaseEvent(eventId) {
  if (!eventId) return;
  await adminDb().collection(STORE_EVENTS).doc(String(eventId)).delete();
}

/**
 * Scrie starea abonamentului pentru un utilizator.
 *
 * Reguli:
 *  - o acordare manuala nu e retrasa niciodata de magazin;
 *  - o notificare mai veche decat cea deja inregistrata e ignorata, ca sa nu
 *    rescriem starea cu date invechite (notificarile pot sosi in alta ordine);
 *  - `abonament` ramane sincronizat, ca aplicatia instalata deja sa functioneze
 *    fara modificari.
 */
export async function applyEntitlement({
  userDocId,
  platform,
  productId = null,
  active,
  expiresAtMs = null,
  autoRenewing = null,
  environment = null,
  source,
  originalKey = null,
  reason = null,
  eventTimeMs = null,
}) {
  if (!userDocId) throw new Error("applyEntitlement: userDocId lipseste");
  if (!source) throw new Error("applyEntitlement: source lipseste");

  const db = adminDb();
  const ref = db.collection(USERS).doc(userDocId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return { applied: false, skipped: "utilizator inexistent" };
    }

    const data = snap.data() || {};
    const previous = data.entitlement || {};

    // Notificare invechita: o ignoram.
    if (
      eventTimeMs &&
      previous.originalKey === originalKey &&
      previous.eventTimeMs &&
      Number(previous.eventTimeMs) > Number(eventTimeMs)
    ) {
      return { applied: false, skipped: "notificare mai veche decat starea curenta" };
    }

    const samePurchase = !originalKey || previous.originalKey === originalKey;

    // Doua cumparari pe acelasi cont: expirarea uneia nu o anuleaza pe cealalta.
    if (!active && !samePurchase && storeEntitlementActive(data)) {
      return { applied: false, skipped: "alta cumparare e inca activa" };
    }

    // Telefonul poate raporta o tranzactie mai veche a aceluiasi abonament.
    if (
      source === "app_link_ios" &&
      samePurchase &&
      previous.expiresAtMs &&
      Number(expiresAtMs || 0) < Number(previous.expiresAtMs)
    ) {
      return { applied: false, skipped: "tranzactie mai veche" };
    }

    const entitlement = {
      active: Boolean(active),
      platform,
      productId,
      expiresAtMs: expiresAtMs ? Number(expiresAtMs) : null,
      autoRenewing,
      environment,
      source,
      originalKey,
      reason,
      eventTimeMs: eventTimeMs ? Number(eventTimeMs) : Date.now(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    const update = { entitlement };

    const hasManualGrant = manualGrantActive(data);
    if (active) {
      update.abonament = ACTIVE_VALUE;
    } else if (hasManualGrant) {
      // Pastram accesul acordat manual, dar notam ca magazinul nu il confirma.
      update.abonament = ACTIVE_VALUE;
      entitlement.keptByManualGrant = true;
    } else {
      update.abonament = INACTIVE_VALUE;
    }

    tx.set(ref, update, { merge: true });
    return { applied: true, active: update.abonament === ACTIVE_VALUE };
  });
}
