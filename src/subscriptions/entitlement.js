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
  const now = admin.firestore.FieldValue.serverTimestamp();

  await ref.set(
    {
      platform,
      userDocId,
      productId,
      // Nu stocam tokenul brut de la Google: e o credentiala. Pastram doar
      // amprenta, suficienta ca sa regasim legatura.
      fingerprint: key,
      updatedAt: now,
      createdAt: now,
    },
    { merge: true }
  );

  return key;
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
      previous.eventTimeMs &&
      Number(previous.eventTimeMs) > Number(eventTimeMs)
    ) {
      return { applied: false, skipped: "notificare mai veche decat starea curenta" };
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

    const hasManualGrant = data.manual_grant === true;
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
