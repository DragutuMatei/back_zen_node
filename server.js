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
  updateUserStats,
  refreshToken,
  verifyApple,
  inside_user_stats,
  getUserByEmail,
  validateGooglePurchase,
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
import { content } from "googleapis/build/src/apis/content/index.js";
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
import { requireUserDoc } from "./src/middleware/require_auth.js";
import {
  signInBackend,
  keepBackendSignedIn,
} from "./src/subscriptions/backend_identity.js";

const app = express();

// const bodyParser = require("body-parser");

app.use(fileUpload());
app.use(bodyParser.json({ limit: "1500mb" }));
app.use(
  bodyParser.urlencoded({
    limit: "1500mb",
    extended: true,
    parameterLimit: 500000,
  })
);
app.use(bodyParser.text({ limit: "1500mb" }));

// app.use(express.json({ limit: "1500mb" }));
// app.use(express.urlencoded({ limit: "1500mb" }));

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

app.post("/addMedCat", addMedCat);
app.get("/getAllMedCats", getAllMedCats);
app.get("/getMedCatById/:id", getMedCatById);
app.post("/deleteMedCatById", deleteMedCatById);
app.get("/getOthers/:id_cat/:tag", getOthers);
app.get("/getOthers2/:id", getOthers2);

app.post("/addMedToCat", addMedToCat);
app.post("/deleteMedFromCat", deleteMedFromCat);
app.get("/getMedFromCatById/:uid/:id", getMedFromCatById);

app.post("/addMessage", addMessage);
app.get("/getAllMessages", getAllMessages);
app.get("/getMessageById/:id", getMessageById);
app.post("/deleteMessage", deleteMessage);

app.post("/addListenCat", addListenCat);
app.get("/getAllListenCats", getAllListenCats);
app.get("/getListenCatById/:id", getListenCatById);
app.post("/deleteListenCatById", deleteListenCatById);
app.get("/getbyid/:id", getbyid);

app.post("/addListenToCat", addListenToCat);
app.post("/deleteListenFromCat", deleteListenFromCat);
app.get("/getListenFromCatById/:uid/:id", getListenFromCatById);

app.post("/addpodcastCat", addpodcastCat);
app.get("/getAllpodcastCats", getAllpodcastCats);
app.get("/getpodcastCatById/:id", getpodcastCatById);
app.post("/deletepodcastCatById", deletepodcastCatById);

app.post("/addpodcastToCat", addpodcastToCat);
app.post("/deletepodcastFromCat", deletepodcastFromCat);
app.get("/getpodcastFromCatById/:uid/:id", getpodcastFromCatById);

app.post("/addyogaCat", addyogaCat);
app.get("/getAllyogaCats", getAllyogaCats);
app.get("/getyogaCatById/:id", getyogaCatById);
app.post("/deleteyogaCatById", deleteyogaCatById);

app.post("/addyogaToCat", addyogaToCat);
app.post("/deleteyogaFromCat", deleteyogaFromCat);
app.get("/getyogaFromCatById/:uid/:id", getyogaFromCatById);

app.get("/getHome", getHome);

app.post("/login", login);
app.post("/register", register);
app.post("/logout", logout);
// Ruta veche accepta orice cerere, de la oricine. Acum e autentificata si
// scrie exclusiv pe contul din token. `updateUserStats` ramane exportat din
// auth.js, dar nu mai e montat nicaieri.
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

app.post("/addPromoCode", addPromoCode);
app.get("/getAllPromoCodes", getAllPromoCodes);
app.post("/updatePromoCode", updatePromoCode);
app.post("/deletePromoCode", deletePromoCode);
app.post("/verifyPromoCode", verifyPromoCode);
app.post("/trackPromoCodeActivation", trackPromoCodeActivation);

app.post("/addStoreCodes", addStoreCodes);
app.get("/getStoreCodesStats", getStoreCodesStats);
app.post("/deleteStoreCodes", deleteStoreCodes);
app.post("/updateStoreCodes", updateStoreCodes);
app.post("/getRawStoreCodes", getRawStoreCodes);
app.post("/deleteSingleStoreCode", deleteSingleStoreCode);

app.post("/api/verifica-abonament", async (req, res) => {
  const { platform, email } = req.body;

  try {
    let result;

    if (platform === "ios") {
      const { receiptData } = req.body;
      if (!receiptData) throw new Error("Lipsește receiptData pentru iOS");
      result = await verifyApple(receiptData);
    } else if (platform === "android") {
      const { purchaseToken, subscriptionId, packageName } = req.body;
      if (!purchaseToken || !subscriptionId || !packageName) {
        throw new Error("Lipsesc datele necesare pentru Android");
      }
      result = await validateGooglePurchase(
        packageName,
        subscriptionId,
        purchaseToken
      );
    } else {
      return res.status(400).json({ error: "Platformă necunoscută" });
    }

    console.log("result:", result);

    if (result.active) {
      let user = await getUserByEmail(email);
      let rasp = await inside_user_stats("abonament", email, user.id);
      if (rasp.ok) {
        res.json({
          ok: true,
          email,
          ...result,
        });
      } else {
        res.json({
          ok: false,
          error: "nu e ok rasp de la inside",
        });
      }
    } else {
      res.status(200).json({ ok: false, error: "nu e activ" });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/getUserByEmail/:email", async (req, res) => {
  let rasp = await getUserByEmail(req.params.email);
  console.log(rasp);
  console.log(req.params.email);
});


// Serverul isi ia o identitate proprie in Firestore, ca regulile de securitate
// sa poata deosebi backend-ul de aplicatie. Daca esueaza, pornirea continua:
// comportamentul ramane exact cel de pana acum.
signInBackend()
  .then(() => keepBackendSignedIn())
  .catch((e) => console.error("[backend-identity]", e?.message || e));

app.listen(PORT, () => console.log(`App listening at port ${PORT}`));
