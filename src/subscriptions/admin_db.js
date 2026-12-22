/**
 * Acces Firestore cu drepturi de administrator, pentru scrierea entitlement-urilor.
 *
 * De ce un app separat: config_fire.js initializeaza firebase-admin FARA
 * credentiale (doar cu apiKey/projectId), ceea ce e suficient ca
 * auth_admin.verifyIdToken() sa verifice semnatura unui ID token, dar NU e
 * suficient pentru a scrie in Firestore ca administrator. Restul backend-ului
 * scrie prin SDK-ul de client, deci trece prin regulile de securitate.
 *
 * Entitlement-urile (cine are abonament) nu au voie sa depinda de reguli de
 * client: le scriem cu un service account real, iar regulile Firestore pot
 * interzice complet scrierea lor din aplicatie.
 */
import admin from "firebase-admin";

const APP_NAME = "entitlements";

function buildCredential() {
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY;
  const projectId = process.env.projectId;

  if (!clientEmail || !privateKey || !projectId) {
    throw new Error(
      "[entitlements] Lipsesc GOOGLE_CLIENT_EMAIL / GOOGLE_PRIVATE_KEY / projectId din .env"
    );
  }

  return admin.credential.cert({
    projectId,
    clientEmail,
    // In .env cheia e pe o singura linie, cu \n scrise literal.
    privateKey: privateKey.replace(/\\n/g, "\n"),
  });
}

let cachedApp = null;

function getApp() {
  if (cachedApp) return cachedApp;

  const existing = admin.apps.find((a) => a && a.name === APP_NAME);
  if (existing) {
    cachedApp = existing;
    return cachedApp;
  }

  cachedApp = admin.initializeApp(
    { credential: buildCredential(), projectId: process.env.projectId },
    APP_NAME
  );
  return cachedApp;
}

export function adminDb() {
  return getApp().firestore();
}

export const USERS = "users";
/** Mapare tranzactie magazin -> utilizator. Scrisa doar de server. */
export const PURCHASE_LINKS = "purchase_links";
/** Jurnal de notificari primite, pentru audit si pentru idempotenta. */
export const STORE_EVENTS = "store_events";
