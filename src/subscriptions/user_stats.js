/**
 * Varianta securizata a lui /updateUserStats.
 *
 * Ruta veche accepta orice cerere, de la oricine: un simplu POST cu
 * { id, key: "abonament", value: "subscribed-old-user" } dadea premium pe
 * orice cont. Aici:
 *
 *  - cererea trebuie sa fie autentificata (middleware `requireUserDoc`);
 *  - se scrie DOAR pe contul din token; `id` din corpul cererii e ignorat,
 *    deci nimeni nu mai poate scrie pe contul altuia;
 *  - doar cheile cunoscute sunt acceptate;
 *  - valorile numerice sunt validate (fara negative, fara valori absurde);
 *  - `abonament` poate fi inchis complet pentru client, cand serverul devine
 *    sursa de adevar (ENTITLEMENTS_SERVER_AUTHORITATIVE=true).
 */
import admin from "firebase-admin";
import { inside_user_stats } from "../auth/auth.js";
import { adminDb, USERS } from "./admin_db.js";
import { ACTIVE_VALUE, manualGrantActive, storeEntitlementActive } from "./entitlement.js";

const COUNTERS = new Set(["med_time", "carduri_alese", "resp_time"]);
const ALLOWED = new Set([...COUNTERS, "abonament", "imgUrl", "lasts"]);

/** Valori acceptate pentru `abonament`. Orice altceva e refuzat. */
const SUBSCRIPTION_VALUES = new Set(["", "subscribed-old-user", "subscribed-new-user"]);

/** Plafoane de bun-simt pentru contoare, ca sa nu poata fi umflate la nesfarsit. */
const COUNTER_MAX = {
  med_time: 24 * 60 * 60, // o zi de ascultare raportata dintr-o singura data
  resp_time: 24 * 60 * 60,
  carduri_alese: 100,
};

function serverIsAuthoritative() {
  return String(process.env.ENTITLEMENTS_SERVER_AUTHORITATIVE || "")
    .toLowerCase()
    .trim() === "true";
}

export async function updateUserStatsSecure(req, res) {
  const { key, value } = req.body || {};
  const userDocId = req.auth.userDocId;

  if (typeof key !== "string" || !ALLOWED.has(key)) {
    return res.status(400).json({ ok: false, error: "Camp neacceptat" });
  }

  if (req.body?.id && req.body.id !== userDocId) {
    // Nu e neaparat un atac: poate fi o versiune veche a aplicatiei. Oricum,
    // scriem pe contul din token, nu pe cel cerut.
    console.warn(
      `[stats] id din cerere (${req.body.id}) difera de contul autentificat (${userDocId}); folosesc contul autentificat`
    );
  }

  if (COUNTERS.has(key)) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > COUNTER_MAX[key]) {
      return res
        .status(400)
        .json({ ok: false, error: "Valoare numerica invalida" });
    }
  }

  if (key === "abonament") {
    if (serverIsAuthoritative()) {
      return res.status(409).json({
        ok: false,
        error:
          "Abonamentul e stabilit de server pe baza magazinului; clientul nu il mai poate seta",
      });
    }
    if (typeof value !== "string" || !SUBSCRIPTION_VALUES.has(value)) {
      return res
        .status(400)
        .json({ ok: false, error: "Valoare de abonament invalida" });
    }

    // Versiunile vechi sterg abonamentul cand nu gasesc bonul pe telefon. Daca
    // serverul stie ca accesul e valabil, nu le lasam. Atingem documentul ca
    // telefonul sa primeasca imediat inapoi valoarea corecta.
    if (value === "") {
      const ref = adminDb().collection(USERS).doc(userDocId);
      const data = (await ref.get()).data() || {};
      if (manualGrantActive(data) || storeEntitlementActive(data)) {
        await ref.update({
          abonament: ACTIVE_VALUE,
          access_confirmed_at: admin.firestore.FieldValue.serverTimestamp(),
        });
        return res.status(200).json({ ok: true });
      }
    }
  }

  try {
    const result = await inside_user_stats(key, value, userDocId);
    if (result && result.ok === false) {
      return res.status(400).json({ ok: false, error: result.error || result.reason });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[stats] scriere esuata:", err?.message || err);
    return res.status(500).json({ ok: false, error: "Eroare interna" });
  }
}
