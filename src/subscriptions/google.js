/**
 * Google Play Real-time Developer Notifications (RTDN) + Play Developer API.
 *
 * Google publica notificarile intr-un topic Pub/Sub, iar Pub/Sub le livreaza
 * prin POST la endpoint-ul nostru. Doua masuri de securitate, independente:
 *
 *  1. Tokenul OIDC din header-ul Authorization e verificat criptografic cu
 *     cheile publice Google si trebuie sa apartina contului de serviciu
 *     configurat (GOOGLE_PUBSUB_SERVICE_ACCOUNT). Fara el, cererea e respinsa.
 *  2. Notificarea in sine e doar un semnal. Starea reala o cerem direct de la
 *     Google (purchases.subscriptionsv2.get), deci continutul mesajului nu
 *     poate fi folosit ca sa ne minta.
 */
import { google } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import config from "../auth/config.js";

const oauthClient = new OAuth2Client();

/** Contul de serviciu cu care Pub/Sub semneaza livrarile. */
const PUSH_SERVICE_ACCOUNT =
  process.env.GOOGLE_PUBSUB_SERVICE_ACCOUNT ||
  process.env.GOOGLE_CLIENT_EMAIL;
/** Audienta asteptata in tokenul OIDC (se configureaza la crearea abonamentului push). */
const PUSH_AUDIENCE =
  process.env.GOOGLE_PUBSUB_AUDIENCE ||
  "https://lobster-app-liens.ondigitalocean.app/webhooks/google";
/** GOOGLE_PACKAGE_NAME din mediu contine un pachet inexistent; acesta e cel publicat. */
const PACKAGE_NAME = "com.brommko.android.zenapp";

/**
 * Verifica faptul ca cererea vine chiar de la Pub/Sub-ul nostru.
 * Arunca eroare daca nu.
 */
export async function assertPubSubRequest(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    throw new Error("lipseste tokenul OIDC de la Pub/Sub");
  }

  if (!PUSH_SERVICE_ACCOUNT || !PUSH_AUDIENCE) {
    throw new Error(
      "GOOGLE_PUBSUB_SERVICE_ACCOUNT / GOOGLE_PUBSUB_AUDIENCE nu sunt configurate"
    );
  }

  const ticket = await oauthClient.verifyIdToken({
    idToken: header.slice("Bearer ".length),
    audience: PUSH_AUDIENCE,
  });

  const payload = ticket.getPayload();
  if (!payload) throw new Error("token OIDC fara payload");
  if (payload.email !== PUSH_SERVICE_ACCOUNT) {
    throw new Error(`token OIDC de la un cont neasteptat: ${payload.email}`);
  }
  if (payload.email_verified !== true) {
    throw new Error("token OIDC cu email neverificat");
  }

  return payload;
}

/** Scoate notificarea din invelisul Pub/Sub. */
export function decodeEnvelope(body) {
  const data = body?.message?.data;
  if (!data) throw new Error("mesaj Pub/Sub fara camp data");

  const json = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
  return {
    messageId: body.message.messageId || null,
    notification: json,
  };
}

let publisherClient = null;

function androidPublisher() {
  if (publisherClient) return publisherClient;

  const auth = new google.auth.JWT({
    email: config.google.clientEmail,
    key: config.google.privateKey,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });

  publisherClient = google.androidpublisher({ version: "v3", auth });
  return publisherClient;
}

/** Stari in care utilizatorul are dreptul sa foloseasca continutul platit. */
const ENTITLED_STATES = new Set([
  "SUBSCRIPTION_STATE_ACTIVE",
  "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
  // Anulat, dar platit pana la finalul perioadei: accesul ramane.
  "SUBSCRIPTION_STATE_CANCELED",
]);

/**
 * Intreaba Google care e starea reala a unui abonament.
 * Aceasta e sursa de adevar, nu continutul notificarii.
 */
export async function fetchSubscriptionState(purchaseToken) {
  const res = await androidPublisher().purchases.subscriptionsv2.get({
    packageName: PACKAGE_NAME,
    token: purchaseToken,
  });

  const d = res.data || {};
  const line =
    [...(d.lineItems || [])].sort(
      (a, b) => Date.parse(b.expiryTime || 0) - Date.parse(a.expiryTime || 0)
    )[0] || {};
  const expiryMs = line.expiryTime ? Date.parse(line.expiryTime) : null;

  const stateSaysEntitled = ENTITLED_STATES.has(d.subscriptionState);
  const notExpired = expiryMs ? expiryMs > Date.now() : false;

  return {
    // Cerem ambele conditii: starea sa permita accesul SI sa nu fi expirat.
    active: stateSaysEntitled && notExpired,
    state: d.subscriptionState || null,
    productId: line.productId || null,
    expiresAtMs: expiryMs,
    autoRenewing: line.autoRenewingPlan
      ? Boolean(line.autoRenewingPlan.autoRenewEnabled)
      : false,
    obfuscatedAccountId:
      d.externalAccountIdentifiers?.obfuscatedExternalAccountId || null,
    // La schimbarea abonamentului Google emite un token nou, legat de cel vechi.
    linkedPurchaseToken: d.linkedPurchaseToken || null,
    acknowledged: d.acknowledgementState || null,
    environment: d.testPurchase ? "Sandbox" : "Production",
  };
}

/** Confirma catre Google ca am inregistrat cumpararea (altfel se ramburseaza automat). */
export async function acknowledge(subscriptionId, purchaseToken) {
  try {
    await androidPublisher().purchases.subscriptions.acknowledge({
      packageName: PACKAGE_NAME,
      subscriptionId,
      token: purchaseToken,
      requestBody: {},
    });
    return true;
  } catch (err) {
    // 400 "already acknowledged" nu e o problema.
    const msg = err?.message || "";
    if (/already acknowledged/i.test(msg)) return true;
    console.error("[google] acknowledge esuat:", msg);
    return false;
  }
}
