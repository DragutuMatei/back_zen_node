# Validarea abonamentelor pe server

Pana acum, dreptul la continut premium se deducea **pe telefon**, din bonul
aflat pe dispozitiv. Daca bonul nu era vizibil — alt cont de magazin, alt sistem
de operare, magazin indisponibil — plata se pierdea, iar singura reparatie era
scrierea manuala in baza de date.

Acum magazinul vorbeste direct cu serverul, iar abonamentul e tinut **pe cont**.

## Fluxul

1. Utilizatorul cumpara in aplicatie.
2. Aplicatia raporteaza cumpararea: `POST /subscription/link` (autentificat).
   Serverul intreaba Apple / Google daca e reala, o leaga de cont si scrie
   dreptul de acces.
3. De aici inainte, magazinele trimit singure notificari la fiecare reinnoire,
   expirare, rambursare sau anulare:
   - Apple -> `POST /webhooks/apple`
   - Google -> `POST /webhooks/google`
4. Aplicatia citeste starea cu `GET /subscription/status`. Verificarea locala a
   bonului ramane doar ca rezerva, pentru cand serverul nu stie nimic.

## Securitate

Webhook-urile nu pot fi autentificate cu tokenul utilizatorului — vin de la
Apple si Google. Fiecare isi dovedeste singur originea:

- **Apple**: `signedPayload` e un JWS semnat cu un lant de certificate care urca
  la Apple Root CA. E verificat cu librarie oficiala Apple
  (`@apple/app-store-server-library`), impreuna cu `bundleId` si mediul.
  Certificatele root sunt in `apple_certs/`, descarcate de pe apple.com.
- **Google**: tokenul OIDC din header e verificat criptografic si trebuie sa
  apartina contului de serviciu din `GOOGLE_PUBSUB_SERVICE_ACCOUNT`. In plus,
  continutul notificarii nu e crezut: starea reala e ceruta de la Google prin
  `purchases.subscriptionsv2.get`.

Notificarile sunt deduplicate dupa identificatorul lor, iar cele mai vechi decat
starea curenta sunt ignorate (pot sosi in alta ordine).

## Configurarea din console

- **Apple** (App Information > App Store Server Notifications): ambele URL-uri
  duc la `/webhooks/apple`, versiunea 2.
- **Google Cloud** (`django-2546a`): topicul `play-rtdn` si abonamentul push
  `play-rtdn-push`, cu token OIDC semnat de contul din `GOOGLE_CLIENT_EMAIL`.
- **Play Console**: acelasi cont de serviciu are acces la comenzile aplicatiei,
  iar Monetization setup trimite notificarile catre `play-rtdn`.

## Comutatorul final

Dupa ce ambele webhook-uri functioneaza si trimit date reale, pune in `.env`:

```
ENTITLEMENTS_SERVER_AUTHORITATIVE=true
```

Din acel moment aplicatia nu mai poate scrie deloc campul `abonament`: singura
sursa ramane magazinul, prin server. Pana atunci, aplicatia il poate scrie (doar
pe propriul cont si doar cu valori valide), ca sa nu existe o fereastra in care
nimeni nu poate primi premium.
