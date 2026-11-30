# TODO

## Valgfritt

- [ ] **Ekte kryptering av private poster.** I dag er «privat» bare diskresjon: databasefilen i Dropbox inneholder alt, og alle kan velge hvem enheten tilhører.
  - Hver person kan få et passord. Private poster (navn, beløp, kategori) krypteres med WebCrypto (PBKDF2 → AES-GCM) før de lagres, så bare den med passordet kan lese dem.
  - Summen per person må fortsatt gå opp for de andre. Den kan lagres ukryptert som en samlet linje («Privat – Kari: 1 290 kr»).
  - Glemt passord betyr at postene er tapt, så det trengs en tydelig advarsel og en mulighet til å eksportere først.

- [ ] **Automatisk henting fra SpareBank 1 (API).** Saldo og transaksjoner hentes automatisk, i stedet for å laste ned CSV og importere for hånd. Undersøkt 30.11.2026, ingenting bygget.
  - **Tilgang:** privatpersoner kan registrere en «personlig klient» på developer.sparebank1.no og får da client_id og client_secret. Tilgangen er strengt personlig: nøkkelen kan ikke deles, og banken overvåker bruken og håndhever en rategrense (transaksjons-API-et har omtrent 60 kall i timen, ifølge et tredjepartsprosjekt).
  - **Innlogging:** OAuth 2 med BankID.
    - `https://api-auth.sparebank1.no/oauth/authorize` gir en kode, som veksles inn på `/oauth/token`.
    - Både innvekslingen og fornyelsen krever **client_secret** (Basic auth).
    - Access-token varer 10 minutter. Refresh-token varer 30 dager og byttes ut ved hver bruk. Brukes det minst én gang i måneden, trengs BankID bare første gang.
  - **Endepunkter** (`https://api.sparebank1.no/personal/banking/…`):
    - `accounts` (Accept `application/vnd.sparebank1.v5+json`)
    - `transactions?accountKey=&fromDate=&toDate=` (Accept `…v1+json`)
    - saldo per kontonummer med `POST accounts/balance`
  - **Hindring:** Draupnir er en statisk nettside uten server. client_secret og et langlivet refresh-token kan ikke ligge trygt i nettleseren, og ingen kilde sier at API-et tillater kall fra nettleseren (CORS). Det trengs altså en liten tjeneste ved siden av.
  - **Forslag:** en liten jobb som henter nye transaksjoner og saldoer et par ganger om dagen og skriver dem som JSON til Dropbox-mappen (`Apps/draupnir/bank/`). Den kan kjøre på en hjemmeserver eller Raspberry Pi med cron, eller som Cloudflare Worker med cron og kryptert lagring av tokenet. Draupnir leser filen ved synk og sender transaksjonene gjennom bankimporten som finnes: lærte regler, «allerede ført fra kvittering» og mikrosparing. Saldoene fyller «Saldo på …» automatisk, slik at spareforslaget alltid har fersk saldo. Ingen hemmeligheter havner i appen.
  - **Valgt løsning (30.11.2026): alt i én Cloudflare Worker (TypeScript), gratisplan.** Ikke Go: Go i Worker krever Wasm/TinyGo, har en grense på 3 MB og mye mas.
    - `GET /login` sender deg til BankID (authorize med `state`). `GET /callback` veksler koden inn til token, med client_secret som Worker-hemmelighet, og lagrer refresh-tokenet kryptert i KV. Redirect-URI-en (`https://<worker>.workers.dev/callback`) registreres hos SpareBank 1.
    - Cron-trigger et par ganger om dagen fornyer tokenet (det byttes ut ved hver bruk, så det lagres på nytt hver gang) og henter kontoer, saldoer og transaksjoner siden forrige henting.
    - Resultatet skrives som JSON til Dropbox (`Apps/draupnir/bank/YYYY-MM-DD.json` eller én løpende fil) med et eget Dropbox-refresh-token som Worker-hemmelighet.
    - `/login` og `/callback` beskyttes, f.eks. med Cloudflare Access eller en hemmelig sti, så ingen andre kan starte innloggingen.
    - Draupnir: leser nye filer ved synk, sender transaksjonene gjennom bankimporten og fyller «Saldo på …» ut fra kontonummeret. En «Sist hentet»-linje varsler hvis jobben har stoppet, for eksempel etter mer enn 30 dager uten fornyelse, så BankID må gjøres på nytt.
  - Kontonummer på kontoene (finnes) kobler bankkontoene til kontoene i appen.
  - Kilder: SpareBank 1s Python-veiledning (github.com/SpareBank1/sb1-personal-client-python-tutorial), sparebank1-cli med TERMS.md (github.com/magnusrodseth/sparebank1-cli), og økonomiflyts sb1-sync, som gjør nettopp dette mot Firestore (github.com/torbmelb88/okonomiflyt). Endepunkter og levetider må sjekkes mot den offisielle dokumentasjonen før noe bygges.
