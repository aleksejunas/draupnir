# TODO

Funksjoner som er bestemt, men ikke laget ennå. Stryk dem når de er ferdige, og
husk at hver funksjon også skal inn i brukermanualen (`js/manual.js`).

## Funksjoner

Ingenting akkurat nå.

## Valgfritt

- [ ] **Kryptere resten av private poster:** id-er med bankteksten (kjøp og
      betalinger fra banken, bankregler), og betalinger og fakturaer på private
      regninger. Navn, kategori og kjøp er kryptert (`js/seal.js`).

## Før en eventuell lansering

- [ ] **Slå på beskyttelse mot spam.** Koden er klar, men av (se README). Lag
      Turnstile-widgeten i Cloudflare, sett `TURNSTILE_SITE_KEY` og publiser, og
      sett så `TURNSTILE_SECRET` i workeren og deploy.
