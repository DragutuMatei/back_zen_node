/**
 * Da backend-ului o identitate proprie in Firestore.
 *
 * Problema: restul backend-ului foloseste SDK-ul de CLIENT (`firebase/firestore`)
 * fara sa fie autentificat. Atata timp cat regulile Firestore sunt deschise
 * (`allow read, write: if true`) functioneaza — dar asta inseamna ca si oricine
 * de pe internet poate citi si scrie toata baza de date.
 *
 * Nu putem inchide regulile fara sa rupem cele 119 apeluri existente. Solutia,
 * fara a rescrie nimic din ele: serverul se autentifica o data, la pornire, cu
 * un token custom emis de Admin SDK, care poarta claim-ul `backend: true`.
 * Din acel moment regulile pot spune "scrierea e permisa doar backend-ului",
 * iar toate apelurile existente continua sa mearga neschimbate.
 */
import admin from "firebase-admin";
import { signInWithCustomToken, onAuthStateChanged } from "firebase/auth";
import { auth } from "../../config_fire.js";
import { adminDb } from "./admin_db.js";

/** Contul tehnic sub care ruleaza serverul. Nu e un utilizator real. */
export const BACKEND_UID = "zen-backend-service";

function adminAuth() {
  adminDb(); // se asigura ca appul cu credentiale e initializat
  const app = admin.apps.find((a) => a && a.name === "entitlements");
  return app.auth();
}

let signingIn = null;

/**
 * Autentifica serverul. Idempotent: apeluri repetate nu creeaza sesiuni noi.
 * Nu arunca: daca esueaza, serverul continua exact ca pana acum.
 */
export async function signInBackend() {
  if (auth.currentUser?.uid === BACKEND_UID) return true;
  if (signingIn) return signingIn;

  signingIn = (async () => {
    try {
      const token = await adminAuth().createCustomToken(BACKEND_UID, {
        backend: true,
      });
      await signInWithCustomToken(auth, token);
      console.log("[backend-identity] server autentificat ca", BACKEND_UID);
      return true;
    } catch (err) {
      console.error(
        "[backend-identity] autentificarea serverului a esuat:",
        err?.message || err
      );
      return false;
    } finally {
      signingIn = null;
    }
  })();

  return signingIn;
}

/** True cand serverul are acces la Firestore cu identitatea lui. */
export function backendReady() {
  return auth.currentUser?.uid === BACKEND_UID;
}

/** Reincearca pana reuseste: fara identitate, regulile Firestore ne-ar refuza. */
export function keepBackendSignedIn() {
  const ensure = async () => {
    if (!backendReady()) await signInBackend();
  };
  onAuthStateChanged(auth, (user) => {
    if (!user) ensure();
  });
  setInterval(ensure, 15000).unref();
}
