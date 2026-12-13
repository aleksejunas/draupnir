# TODO

Funksjoner som er bestemt, men ikke laget ennå. Stryk dem når de er ferdige, og husk at hver funksjon også skal inn i brukermanualen (`js/manual.js`).

## Funksjoner

Ingenting akkurat nå.

## Valgfritt

- [ ] **Ekte kryptering av private poster.** I dag er «privat» bare diskresjon: databasefilen i Dropbox inneholder alt, og alle kan velge hvem enheten tilhører.
  - Hver person kan få et passord. Private poster (navn, beløp, kategori) krypteres med WebCrypto (PBKDF2 → AES-GCM) før de lagres, så bare den med passordet kan lese dem.
  - Summen per person må fortsatt gå opp for de andre. Den kan lagres ukryptert som en samlet linje («Privat – Kari: 1 290 kr»).
  - Glemt passord betyr at postene er tapt, så det trengs en tydelig advarsel og en mulighet til å eksportere først.

## Før en eventuell lansering

- [ ] **Slå på beskyttelse mot spam.** Koden er klar, men av (se README). Lag Turnstile-widgeten i Cloudflare, sett `TURNSTILE_SITE_KEY` og publiser, og sett så `TURNSTILE_SECRET` i workeren og deploy.
