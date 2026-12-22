import express from "express";
import cors from "cors";
import {
  addMedCat,
  getAllMedCats,
  getMedCatById,
  deleteMedCatById,
  getOthers,
  getOthers2,
} from "./src/meditations/categories.js";
import fileUpload from "express-fileupload";
import {
  addMedToCat,
  deleteMedFromCat,
  getMedFromCatById,
} from "./src/meditations/meditations.js";
import {
  addMessage,
  deleteMessage,
  getAllMessages,
  getMessageById,
} from "./src/messages/messages.js";
import {
  checkLogged,
  login,
  logout,
  register,
  refreshToken,
} from "./src/auth/auth.js";
import {
  addListenCat,
  deleteListenCatById,
  getAllListenCats,
  getbyid,
  getListenCatById,
} from "./src/listen/categories.js";
import {
  addListenToCat,
  deleteListenFromCat,
  getListenFromCatById,
} from "./src/listen/listen.js";
import {
  addpodcastCat,
  deletepodcastCatById,
  getAllpodcastCats,
  getpodcastCatById,
} from "./src/podcast/categories.js";
import {
  addpodcastToCat,
  deletepodcastFromCat,
  getpodcastFromCatById,
} from "./src/podcast/podcast.js";
import {
  addyogaCat,
  deleteyogaCatById,
  getAllyogaCats,
  getyogaCatById,
} from "./src/yoga/categories.js";
import {
  addyogaToCat,
  deleteyogaFromCat,
  getyogaFromCatById,
} from "./src/yoga/yoga.js";
import bodyParser from "body-parser";

import { getHome } from "./src/utils/home.js";
import { getinfos } from "./src/utils/infos.js";
import {
  addPromoCode,
  getAllPromoCodes,
  updatePromoCode,
  deletePromoCode,
  verifyPromoCode,
  trackPromoCodeActivation
} from "./src/promo_codes/promo_codes.js";
import {
  addStoreCodes,
  getStoreCodesStats,
  deleteStoreCodes,
  updateStoreCodes,
  getRawStoreCodes,
  deleteSingleStoreCode
} from "./src/promo_codes/store_codes.js";

// --- Validare abonamente pe server ---
import {
  appleWebhook,
  googleWebhook,
  linkSubscription,
  subscriptionStatus,
} from "./src/subscriptions/routes.js";
import { updateUserStatsSecure } from "./src/subscriptions/user_stats.js";
import { requireUserDoc, requireAdmin } from "./src/middleware/require_auth.js";
import {
  signInBackend,
  backendReady,
  keepBackendSignedIn,
} from "./src/subscriptions/backend_identity.js";

import { rateLimit } from "./src/middleware/rate_limit.js";

const app = express();

// const bodyParser = require("body-parser");

app.use(fileUpload());
app.use(bodyParser.json({ limit: "25mb" }));
app.use(
  bodyParser.urlencoded({
    limit: "25mb",
    extended: true,
    parameterLimit: 500000,
  })
);
app.use(bodyParser.text({ limit: "25mb" }));

// app.use(express.json({ limit: "25mb" }));
// app.use(express.urlencoded({ limit: "25mb" }));

app.use(express.json());

app.use(function (req, res, next) {
  // Website you wish to allow to connect
  res.setHeader("Access-Control-Allow-Origin", process.env.front_link);

  // Request methods you wish to allow
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS, PUT, PATCH, DELETE"
  );

  // Request headers you wish to allow
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-Requested-With,content-type,Authorization"
  );

  // Set to true if you need the website to include cookies in the requests sent
  // to the API (e.g. in case you use sessions)
  res.setHeader("Access-Control-Allow-Credentials", true);

  // Pass to next layer of middleware
  next();
});

const PORT = process.env.PORT || 3001;

app.post("/addMedCat", requireAdmin, addMedCat);
app.get("/getAllMedCats", getAllMedCats);
app.get("/getMedCatById/:id", getMedCatById);
app.post("/deleteMedCatById", requireAdmin, deleteMedCatById);
app.get("/getOthers/:id_cat/:tag", getOthers);
app.get("/getOthers2/:id", getOthers2);

app.post("/addMedToCat", requireAdmin, addMedToCat);
app.post("/deleteMedFromCat", requireAdmin, deleteMedFromCat);
app.get("/getMedFromCatById/:uid/:id", getMedFromCatById);

app.post("/addMessage", requireAdmin, addMessage);
app.get("/getAllMessages", getAllMessages);
app.get("/getMessageById/:id", getMessageById);
app.post("/deleteMessage", requireAdmin, deleteMessage);

app.post("/addListenCat", requireAdmin, addListenCat);
app.get("/getAllListenCats", getAllListenCats);
app.get("/getListenCatById/:id", getListenCatById);
app.post("/deleteListenCatById", requireAdmin, deleteListenCatById);
app.get("/getbyid/:id", getbyid);

app.post("/addListenToCat", requireAdmin, addListenToCat);
app.post("/deleteListenFromCat", requireAdmin, deleteListenFromCat);
app.get("/getListenFromCatById/:uid/:id", getListenFromCatById);

app.post("/addpodcastCat", requireAdmin, addpodcastCat);
app.get("/getAllpodcastCats", getAllpodcastCats);
app.get("/getpodcastCatById/:id", getpodcastCatById);
app.post("/deletepodcastCatById", requireAdmin, deletepodcastCatById);

app.post("/addpodcastToCat", requireAdmin, addpodcastToCat);
app.post("/deletepodcastFromCat", requireAdmin, deletepodcastFromCat);
app.get("/getpodcastFromCatById/:uid/:id", getpodcastFromCatById);

app.post("/addyogaCat", requireAdmin, addyogaCat);
app.get("/getAllyogaCats", getAllyogaCats);
app.get("/getyogaCatById/:id", getyogaCatById);
app.post("/deleteyogaCatById", requireAdmin, deleteyogaCatById);

app.post("/addyogaToCat", requireAdmin, addyogaToCat);
app.post("/deleteyogaFromCat", requireAdmin, deleteyogaFromCat);
app.get("/getyogaFromCatById/:uid/:id", getyogaFromCatById);

app.get("/getHome", getHome);

app.post("/login", login);
app.post("/register", register);
app.post("/logout", logout);
// Ruta veche accepta orice cerere, de la oricine. Acum e autentificata si
// scrie exclusiv pe contul din token.
app.post("/updateUserStats", requireUserDoc, updateUserStatsSecure);
app.get("/user", checkLogged);
app.post("/refreshToken", refreshToken);

// --- Abonamente: sursa de adevar e magazinul, nu dispozitivul ---
// Webhook-urile nu folosesc tokenul utilizatorului: isi verifica singure
// originea (semnatura Apple, respectiv token OIDC de la Pub/Sub).
app.post("/webhooks/apple", appleWebhook);
app.post("/webhooks/google", googleWebhook);
app.post("/subscription/link", requireUserDoc, linkSubscription);
app.get("/subscription/status", requireUserDoc, subscriptionStatus);

app.get("/getinfos/:id", getinfos);

app.post("/addPromoCode", requireAdmin, addPromoCode);
app.get("/getAllPromoCodes", requireAdmin, getAllPromoCodes);
app.post("/updatePromoCode", requireAdmin, updatePromoCode);
app.post("/deletePromoCode", requireAdmin, deletePromoCode);
// Fiecare cod de magazin valid e consumat la verificare: limitam ghicitul.
app.post("/verifyPromoCode", rateLimit({ max: 30, windowMs: 600000 }), verifyPromoCode);
app.post("/trackPromoCodeActivation", trackPromoCodeActivation);

app.post("/addStoreCodes", requireAdmin, addStoreCodes);
app.get("/getStoreCodesStats", requireAdmin, getStoreCodesStats);
app.post("/deleteStoreCodes", requireAdmin, deleteStoreCodes);
app.post("/updateStoreCodes", requireAdmin, updateStoreCodes);
app.post("/getRawStoreCodes", requireAdmin, getRawStoreCodes);
app.post("/deleteSingleStoreCode", requireAdmin, deleteSingleStoreCode);

// Fara detalii interne: spune doar daca serverul poate citi baza de date.
app.get("/healthz", (req, res) => {
  const ready = backendReady();
  res.status(ready ? 200 : 503).json({ ok: ready });
});

// O eroare neprinsa intr-o ruta nu trebuie sa opreasca serverul pentru toti.
process.on("unhandledRejection", (err) =>
  console.error("[server] eroare neprinsa:", err?.message || err)
);

// Intai identitatea in Firestore, apoi primim cereri. Asteptam cel mult 15s:
// daca Firebase intarzie, pornim oricum si reincercam in fundal.
await Promise.race([
  signInBackend(),
  new Promise((resolve) => setTimeout(resolve, 15000)),
]);
keepBackendSignedIn();

app.listen(PORT, () => console.log(`App listening at port ${PORT}`));
