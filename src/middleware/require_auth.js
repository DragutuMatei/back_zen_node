/**
 * Autentificare obligatorie, pe baza ID token-ului Firebase trimis de aplicatie.
 *
 * Pune pe `req.auth`:
 *   uid        - UID-ul din Firebase Authentication
 *   email      - emailul din token (verificat de Firebase, nu de client)
 *   userDocId  - id-ul documentului din colectia `users`
 *
 * Aplicatia foloseste id-ul documentului Firestore drept identitate, iar
 * legatura dintre Auth si Firestore e emailul. Nu luam niciodata id-ul din
 * corpul cererii: altfel oricine autentificat ar putea scrie pe contul altuia.
 */
import admin from "firebase-admin";
import { adminDb, USERS } from "../subscriptions/admin_db.js";
import { bearerToken } from "../auth/bearer.js";

function adminAuth() {
  const app = admin.apps.find((a) => a && a.name === "entitlements");
  if (!app) {
    // admin_db.js creeaza appul la prima utilizare.
    adminDb();
    return admin.apps.find((a) => a && a.name === "entitlements").auth();
  }
  return app.auth();
}

export async function requireAuth(req, res, next) {
  const token = bearerToken(req);
  if (!token) {
    return res
      .status(401)
      .json({ ok: false, error: "Lipseste tokenul de autentificare" });
  }

  let decoded;
  try {
    decoded = await adminAuth().verifyIdToken(token);
  } catch (err) {
    console.error("[auth] token respins:", err?.message || err);
    return res
      .status(401)
      .json({ ok: false, error: "Token expirat sau invalid" });
  }

  const email = decoded.email;
  if (!email) {
    return res.status(401).json({ ok: false, error: "Token fara email" });
  }

  let userDocId = null;
  try {
    const snap = await adminDb()
      .collection(USERS)
      .where("email", "==", email)
      .limit(1)
      .get();
    if (!snap.empty) userDocId = snap.docs[0].id;
  } catch (err) {
    console.error("[auth] cautarea utilizatorului a esuat:", err?.message || err);
    return res.status(500).json({ ok: false, error: "Eroare interna" });
  }

  req.auth = { uid: decoded.uid, email, userDocId };
  return next();
}

/** Ca `requireAuth`, dar cere si sa existe documentul utilizatorului. */
export async function requireUserDoc(req, res, next) {
  return requireAuth(req, res, () => {
    if (!req.auth.userDocId) {
      return res
        .status(404)
        .json({ ok: false, error: "Contul nu exista in baza de date" });
    }
    return next();
  });
}

const ADMIN_ENFORCED = process.env.ADMIN_AUTH_ENFORCED === "true";

const ADMIN_EMAILS = new Set(
  (process.env.ADMIN_EMAILS || "mateidr7@gmail.com,admin@zenapp.ro")
    .split(",")
    .map((e) => e.trim().toLowerCase())
);

/**
 * Rutele panoului de administrare. Pana acum verificarea se facea doar in
 * browser: oricine putea sterge meditatii sau citi codurile de reducere cu un
 * simplu POST.
 */
export async function requireAdmin(req, res, next) {
  const token = bearerToken(req);
  let email = null;
  if (token) {
    try {
      email = (await adminAuth().verifyIdToken(token)).email?.toLowerCase();
    } catch (err) {
      console.error("[admin] token respins:", err?.message || err);
    }
  }
  if (email && ADMIN_EMAILS.has(email)) return next();

  // Etapa 1: panoul inca nu trimite tokenul. Se blocheaza dupa ce e publicat.
  if (!ADMIN_ENFORCED) {
    console.warn("[admin] cerere fara drepturi, inca permisa:", req.path);
    return next();
  }
  return res
    .status(email ? 403 : 401)
    .json({ ok: false, error: "Acces permis doar administratorilor" });
}
