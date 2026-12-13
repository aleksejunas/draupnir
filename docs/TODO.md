# TODO

Funksjoner som er bestemt, men ikke laget ennå. Stryk dem når de er ferdige, og husk at hver funksjon også skal inn i brukermanualen (`js/manual.js`).

## Funksjoner

- [ ] **Hva er nytt etter en oppdatering.** Når appen er oppdatert til en ny versjon, vises et vindu med de siste endringene (kort og enkelt, på norsk), så alle i husstanden får vite hva som er nytt. Vises én gang per versjon per enhet, og kan åpnes igjen fra Oppsett.
- [ ] **Lån og gjeld.** Restgjeld, rente og nedbetalingsplan (annuitet eller serie). Vise hvor mye som er betalt ned, og hva det gir å betale ekstra. Terminbeløpet kan kobles til en regningspost, så det trekkes som i dag.
- [ ] **Formue over tid.** Saldo på sparekontoer og eiendeler (bolig, bil, aksjer) minus gjeld, med en kurve per måned. Krever lån og gjeld, og et øyeblikksbilde av saldoene per måned.
- [ ] **Bankkobling: overføringer fra sjekklisten på lønningsdagen.** Knappen «Overfør» ved hver rad sender overføringen mellom egne SpareBank 1-kontoer (`transfer/debit`) etter en bekreftelse, og krysser av raden.

## Valgfritt

- [ ] **Ekte kryptering av private poster.** I dag er «privat» bare diskresjon: databasefilen i Dropbox inneholder alt, og alle kan velge hvem enheten tilhører.
  - Hver person kan få et passord. Private poster (navn, beløp, kategori) krypteres med WebCrypto (PBKDF2 → AES-GCM) før de lagres, så bare den med passordet kan lese dem.
  - Summen per person må fortsatt gå opp for de andre. Den kan lagres ukryptert som en samlet linje («Privat – Kari: 1 290 kr»).
  - Glemt passord betyr at postene er tapt, så det trengs en tydelig advarsel og en mulighet til å eksportere først.

## Før en eventuell lansering

- [ ] **Beskyttelse mot spam** når noen lager en husstand (Cloudflare Turnstile i `server/worker.js`).
- [ ] **Personvernerklæring:** hva som lagres hvor (enheten, husstandsserveren kryptert, Dropbox, Anthropic for kvitteringer).
