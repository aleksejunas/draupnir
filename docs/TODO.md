# TODO

Funksjoner som er bestemt, men ikke laget ennå. Stryk dem når de er ferdige, og husk at hver funksjon også skal inn i brukermanualen (`js/manual.js`).

## Funksjoner

- [ ] **Lån og gjeld.** Restgjeld, rente og nedbetalingsplan (annuitet eller serie). Vise hvor mye som er betalt ned, og hva det gir å betale ekstra. Terminbeløpet kan kobles til en regningspost, så det trekkes som i dag.
- [ ] **Formue over tid.** Saldo på sparekontoer og eiendeler (bolig, bil, aksjer) minus gjeld, med en kurve per måned. Krever lån og gjeld, og et øyeblikksbilde av saldoene per måned.
- [ ] **Varsel om lav saldo.** Bygger på varslene som finnes (`js/notify.js`): varsle når «Igjen til neste utbetaling» går under en grense du setter. Grensen skrives inn i varselplanen, så service workeren kan sjekke den.
- [ ] **Ubrukt budsjett til neste måned.** Månedsavslutningen deler i dag det som ble til overs mellom kos og sparing. Det som mangler, er et tredje valg: la det følge posten som et ekstra budsjett neste måned (for eksempel mat +500 kr).
- [ ] **Fakturaer: betaling er ikke det samme som forpliktelse.** En banktransaksjon på en post med fakturaer føres ikke på betalingsmåneden, men fordeles på ubetalte fakturaer (tabell `allocations(tx_id, tx_date, invoice_id, amount)`): samme post, beløp som går opp i hele fakturaer, eldste først (422 kr dekker september og oktober). Kan overstyres for hånd i bankgjennomgangen. Fakturaer uten betaling merkes «Ubetalt». Krever at transaksjons-ID, dato og beløp lagres for disse betalingene: oppdater personvernteksten.
- [ ] **Bankkobling: overføringer fra sjekklisten på lønningsdagen.** Knappen «Overfør» ved hver rad sender overføringen mellom egne SpareBank 1-kontoer (`transfer/debit`) etter en bekreftelse, og krysser av raden.

## Valgfritt

- [ ] **Ekte kryptering av private poster.** I dag er «privat» bare diskresjon: databasefilen i Dropbox inneholder alt, og alle kan velge hvem enheten tilhører.
  - Hver person kan få et passord. Private poster (navn, beløp, kategori) krypteres med WebCrypto (PBKDF2 → AES-GCM) før de lagres, så bare den med passordet kan lese dem.
  - Summen per person må fortsatt gå opp for de andre. Den kan lagres ukryptert som en samlet linje («Privat – Kari: 1 290 kr»).
  - Glemt passord betyr at postene er tapt, så det trengs en tydelig advarsel og en mulighet til å eksportere først.

## Før en eventuell lansering

- [ ] **Beskyttelse mot spam** når noen lager en husstand (Cloudflare Turnstile i `server/worker.js`).
- [ ] **Personvernerklæring:** hva som lagres hvor (enheten, husstandsserveren kryptert, Dropbox, Anthropic for kvitteringer).
