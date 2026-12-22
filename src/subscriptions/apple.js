/**
 * App Store Server Notifications V2 — verificare si interpretare.
 *
 * Apple trimite un JWS semnat cu un lant de certificate care urca pana la
 * Apple Root CA. Verificam semnatura cu librarie oficiala Apple
 * (@apple/app-store-server-library), nu cu decodare manuala: o notificare
 * nesemnata sau semnata de altcineva e respinsa inainte de a atinge baza de
 * date. Fara asta, oricine ar putea trimite un POST si si-ar acorda abonament.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  SignedDataVerifier,
  Environment,
  NotificationTypeV2,
} from "@apple/app-store-server-library";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const APPLE_BUNDLE_ID =
  process.env.APPLE_BUNDLE_ID || "com.zenapp.records";
export const APPLE_APP_ID = Number(process.env.APPLE_APP_ID || 1543204169);

/** Certificatele root publice Apple, descarcate de pe apple.com. */
function loadRootCertificates() {
  const dir = path.join(__dirname, "apple_certs");
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".cer"))
    .map((f) => fs.readFileSync(path.join(dir, f)));
}

const verifiers = new Map();

function verifierFor(environment) {
  if (verifiers.has(environment)) return verifiers.get(environment);

  const verifier = new SignedDataVerifier(
    loadRootCertificates(),
    // Verificare online a revocarii certificatelor. Costa un apel de retea,
    // dar un certificat revocat nu trebuie sa mai fie acceptat.
    true,
    environment,
    APPLE_BUNDLE_ID,
    environment === Environment.PRODUCTION ? APPLE_APP_ID : undefined
  );

  verifiers.set(environment, verifier);
  return verifier;
}

/**
 * Citeste mediul din payload FARA a avea incredere in el.
 * Serveste doar la alegerea verificatorului; semnatura si bundleId sunt oricum
 * validate dupa aceea, deci un payload care minte aici pica la verificare.
 */
function peekEnvironment(signedPayload) {
  try {
    const body = signedPayload.split(".")[1];
    const json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return json?.data?.environment === Environment.SANDBOX
      ? Environment.SANDBOX
      : Environment.PRODUCTION;
  } catch {
    return Environment.PRODUCTION;
  }
}

/** Verifica semnatura si returneaza notificarea decodata. */
export async function verifyNotification(signedPayload) {
  if (typeof signedPayload !== "string" || signedPayload.split(".").length !== 3) {
    throw new Error("signedPayload absent sau malformat");
  }

  const guessed = peekEnvironment(signedPayload);

  try {
    return await verifierFor(guessed).verifyAndDecodeNotification(signedPayload);
  } catch (first) {
    // Daca mediul ghicit a fost gresit, incercam celalalt. Orice alta eroare
    // (semnatura invalida, bundleId gresit) va pica si aici.
    const other =
      guessed === Environment.PRODUCTION
        ? Environment.SANDBOX
        : Environment.PRODUCTION;
    try {
      return await verifierFor(other).verifyAndDecodeNotification(signedPayload);
    } catch {
      throw first;
    }
  }
}

/** Decodeaza tranzactia si informatiile de reinnoire dintr-o notificare verificata. */
export async function decodeNotificationData(notification) {
  const environment =
    notification?.data?.environment === Environment.SANDBOX
      ? Environment.SANDBOX
      : Environment.PRODUCTION;
  const verifier = verifierFor(environment);

  let transaction = null;
  let renewal = null;

  if (notification?.data?.signedTransactionInfo) {
    transaction = await verifier.verifyAndDecodeTransaction(
      notification.data.signedTransactionInfo
    );
  }
  if (notification?.data?.signedRenewalInfo) {
    renewal = await verifier.verifyAndDecodeRenewalInfo(
      notification.data.signedRenewalInfo
    );
  }

  return { transaction, renewal, environment };
}

/**
 * Tipuri de notificare care inseamna "acces retras imediat", indiferent de
 * data de expirare din tranzactie.
 */
const REVOKING = new Set([
  NotificationTypeV2.REFUND,
  NotificationTypeV2.REVOKE,
  NotificationTypeV2.EXPIRED,
  NotificationTypeV2.GRACE_PERIOD_EXPIRED,
]);

/**
 * Traduce o notificare Apple intr-o stare de abonament.
 * Nu scrie nimic: doar interpreteaza.
 */
export function interpret(notification, transaction, renewal) {
  const type = notification?.notificationType;
  const expiresAtMs = transaction?.expiresDate
    ? Number(transaction.expiresDate)
    : null;

  let active;
  if (REVOKING.has(type)) {
    active = false;
  } else if (transaction?.revocationDate) {
    // Rambursata: accesul se retrage chiar daca data de expirare e in viitor.
    active = false;
  } else if (expiresAtMs) {
    active = expiresAtMs > Date.now();
  } else {
    active = false;
  }

  return {
    active,
    productId: transaction?.productId || null,
    expiresAtMs,
    autoRenewing:
      typeof renewal?.autoRenewStatus === "number"
        ? renewal.autoRenewStatus === 1
        : null,
    originalTransactionId: transaction?.originalTransactionId || null,
    appAccountToken: transaction?.appAccountToken || null,
    reason: `${type}${notification?.subtype ? ":" + notification.subtype : ""}`,
    eventTimeMs: notification?.signedDate
      ? Number(notification.signedDate)
      : Date.now(),
  };
}

/**
 * Verificarea unui bon (receipt) trimis de aplicatie.
 *
 * Folosita la legarea unei cumparari de cont, cand aplicatia raporteaza prima
 * data achizitia. Doua corecturi fata de implementarea veche din auth.js:
 *   - se incearca intai PRODUCTIE, apoi sandbox la status 21007 (varianta veche
 *     lovea doar sandbox, deci orice bon real era respins);
 *   - secretul nu mai e scris in cod, ci citit din mediu.
 */
const APPLE_VERIFY_PRODUCTION = "https://buy.itunes.apple.com/verifyReceipt";
const APPLE_VERIFY_SANDBOX = "https://sandbox.itunes.apple.com/verifyReceipt";

export async function verifyReceipt(receiptData) {
  // StoreKit 2 (implicit in aplicatie) trimite o tranzactie semnata JWS, nu un
  // bon clasic. Se verifica local, cu certificatele Apple, fara secret.
  if (typeof receiptData === "string" && receiptData.split(".").length === 3) {
    return verifyTransactionJws(receiptData);
  }

  const axios = (await import("axios")).default;
  const password = process.env.APPLE_SHARED_SECRET;

  if (!password) {
    throw new Error("APPLE_SHARED_SECRET nu e configurat");
  }
  if (!receiptData) {
    throw new Error("receiptData lipseste");
  }

  const payload = {
    "receipt-data": receiptData,
    password,
    "exclude-old-transactions": false,
  };

  let body = (await axios.post(APPLE_VERIFY_PRODUCTION, payload)).data;

  // 21007 = bon de sandbox trimis la productie. Asta se intampla pentru
  // fiecare build TestFlight si pentru recenzorii Apple.
  if (body.status === 21007) {
    body = (await axios.post(APPLE_VERIFY_SANDBOX, payload)).data;
  }

  if (body.status !== 0) {
    throw new Error(`Bon Apple invalid (status ${body.status})`);
  }

  const all = body.latest_receipt_info || [];
  if (all.length === 0) {
    return { active: false, productId: null, expiresAtMs: null, originalTransactionId: null };
  }

  const latest = [...all].sort(
    (a, b) => Number(b.expires_date_ms || 0) - Number(a.expires_date_ms || 0)
  )[0];

  const expiresAtMs = latest.expires_date_ms ? Number(latest.expires_date_ms) : null;
  const revoked = Boolean(latest.cancellation_date_ms);

  return {
    active: !revoked && Boolean(expiresAtMs) && expiresAtMs > Date.now(),
    productId: latest.product_id || null,
    expiresAtMs,
    originalTransactionId: latest.original_transaction_id || null,
    environment: body.environment === "Sandbox" ? "Sandbox" : "Production",
  };
}

async function verifyTransactionJws(jws) {
  let tx;
  let environment = Environment.PRODUCTION;
  try {
    tx = await verifierFor(environment).verifyAndDecodeTransaction(jws);
  } catch (first) {
    environment = Environment.SANDBOX; // TestFlight si recenzorii Apple
    try {
      tx = await verifierFor(environment).verifyAndDecodeTransaction(jws);
    } catch {
      throw first;
    }
  }

  const expiresAtMs = tx.expiresDate ? Number(tx.expiresDate) : null;
  return {
    active: !tx.revocationDate && Boolean(expiresAtMs) && expiresAtMs > Date.now(),
    productId: tx.productId || null,
    expiresAtMs,
    originalTransactionId: tx.originalTransactionId || null,
    environment,
  };
}
