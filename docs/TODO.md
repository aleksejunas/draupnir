# TODO

Funksjoner som er bestemt, men ikke laget ennå. Stryk dem når de er ferdige, og husk at hver funksjon også skal inn i brukermanualen (`manual.js`).

## Funksjoner

- [ ] **Lån og gjeld.** Restgjeld, rente og nedbetalingsplan (annuitet eller serie). Vise hvor mye som er betalt ned, og hva det gir å betale ekstra. Terminbeløpet kan kobles til en regningspost, så det trekkes som i dag.
- [ ] **Formue over tid.** Saldo på sparekontoer og eiendeler (bolig, bil, aksjer) minus gjeld, med en kurve per måned. Krever lån og gjeld, og et øyeblikksbilde av saldoene per måned.
- [ ] **Varsel om lav saldo.** Bygger på varslene som finnes (`notify.js`): varsle når «Igjen til neste utbetaling» går under en grense du setter. Grensen skrives inn i varselplanen, så service workeren kan sjekke den.
- [ ] **Ubrukt budsjett til neste måned.** Månedsavslutningen deler i dag det som ble til overs mellom kos og sparing. Det som mangler, er et tredje valg: la det følge posten som et ekstra budsjett neste måned (for eksempel mat +500 kr).

## Før en eventuell lansering

- [ ] **Beskyttelse mot spam** når noen lager en husstand (Cloudflare Turnstile i `server/worker.js`).
- [ ] **Personvernerklæring:** hva som lagres hvor (enheten, husstandsserveren kryptert, Dropbox, Anthropic for kvitteringer).
