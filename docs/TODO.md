# TODO

Funksjoner som er bestemt, men ikke laget ennå. Stryk dem når de er ferdige, og
husk at hver funksjon også skal inn i brukermanualen (`js/manual.js`).

## Funksjoner

- [ ] **Navn og konto på nye poster fra en faktura.** Når fakturavinduet lager
      en ny post («Ny regning»), skal navnet kunne rettes der og da, med et
      kort forslag (for eksempel «Bilforsikring» i stedet for hele linjen fra
      fakturaen). Ta gjerne med et valg av konto for de nye postene, så de
      ikke havner på hovedbrukskontoen (`renderInvoice` og `newInvoiceBill` i
      `js/invoice.js`).

## Før en eventuell lansering

- [ ] **Slå på beskyttelse mot spam.** Koden er klar, men av (se README). Lag
      Turnstile-widgeten i Cloudflare, sett `TURNSTILE_SITE_KEY` og publiser, og
      sett så `TURNSTILE_SECRET` i workeren og deploy.
