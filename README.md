# Draupnir

Et budsjett for husholdningen: faste og variable utgifter, inntekter fra flere
kilder, kategorier med underkategorier og hvem som betaler hva. Appen er en PWA
som fungerer like godt på mobilen når du har et ledig øyeblikk som på PC-en med
tastaturet.

## Navnet

> *Draupnir* betyr «den som drypper».

I norrøn mytologi er Draupnir Odins gullring. Den ble smidd av dvergbrødrene
**Brokk og Eitri (Sindre)**. Bakgrunnen var et veddemål med Loke om hvem som
kunne lage de beste gavene til gudene. Fra samme smie kom også Tors hammer
Mjølne og Frøys gullgalt Gullinbuste.

Ringen har en særlig egenskap: **hver niende natt drypper det åtte nye
gullringer fra den, like tunge som den selv.** Det er rikdom som vokser jevnt og
av seg selv, i fast rytme, natt etter natt.

Ringen er med i flere av fortellingene:

- Da Balder døde, la Odin Draupnir på likbålet hans. Hermod red til Hel for å be
  om at Balder måtte få komme tilbake. Balder sendte ringen med ham tilbake til
  Odin som et minne, og ringen kom dermed tilbake fra dødsriket.
- I *Skirnesmål* tilbyr Skirne ringen til jotunkvinnen Gerd for at hun skal
  gifte seg med Frøy. Hun avslår: hun mangler ikke gull i farens gård.

Kildene er Snorres *Edda* (*Gylvaginning* og *Skaldskaparmål*) og eddadiktet
*Skirnesmål*.

**Hvorfor navnet passer:** et budsjett handler om det samme som ringen. Det er
en fast syklus, måned etter måned, der det som blir til overs får dryppe videre
og vokse. Draupnir holder oversikt over rytmen, så det blir noe igjen å legge
til side.

## Hva appen gjør

- **Poster** for inntekter og utgifter, med kategori og underkategori (for
  eksempel Abonnement › Strømmetjenester › Netflix). Nye kategorier lager du ved
  å skrive dem inn.
- **Fast eller variabelt beløp**, og betaling hver måned, hvert kvartal eller
  hvert år. Kvartal og år regnes om til et beløp per måned.
- **Personer:** registrer hvem som har inntektene og betaler utgiftene, og
  filtrer på dem. Poster uten person regnes som felles.
- **Notat på posten** (kolonnen `note` i `items`): fritekst som vises i kursiv
  under posten og søkes i. Den synkes med posten, og på private poster låses
  den med navnet (`SEAL_SPEC.items`). Notatet sendes ikke til Claude.
- **Oversikt:** «Igjen til neste utbetaling» er ett kort. Med flere brukskontoer
  står summen øverst og hver konto i bruk (med saldo, regninger eller inntekt)
  som en lukket rad med sitt beløp og neste utbetaling. Raden åpnes for saldo og
  regninger. Brukskontoer uten noe på seg samles i én lukket linje, med en
  snarvei til Oppsett for å gi dem riktig type. Spareforslaget viser de samme
  kontoene. De mindre brukte kortene lenger ned (Året, Betalingsplan,
  Prisendringer, Per person) er lukket til du trykker på overskriften, og
  telefonen husker valget.
- **Snart:** øverst på Oversikt står det som skjer de nærmeste dagene: regninger
  som trekkes i dag og de neste tre dagene (samlet per dag), inntekt som kommer
  i dag og må føres, engangsposter den neste uken og saldo som er mer enn tre
  dager gammel. Er appen installert, vises antallet også på app-ikonet (der
  telefonen støtter det).
- **Igjen til neste utbetaling:** øverst på Oversikt. Du skriver inn saldoen på
  brukskontoen, og appen trekker fra regningene som går før neste inntekt
  kommer. Da ser du hva du har igjen til mat og forbruk, og omtrent hvor mye det
  blir per dag. Er saldoen noen dager gammel, regnes trekk, innbetalinger og
  kjøp etter det med, og beløpet merkes «≈» som et anslag. Etter to uker ber
  appen deg oppdatere saldoen. Saldoen kan også skrives inn i bankimporten
  («Saldo etter siste transaksjon»). Da gjelder den fra datoen på siste
  transaksjon, men en nyere saldo du har skrevet inn selv, blir ikke
  overskrevet.
- **Kontoer:** har dere egne kontoer til regninger (bil, forsikring, bolig,
  strøm, et kort til abonnementer), legger du dem inn under *Oppsett → Kontoer*
  og velger konto på postene. Regninger på andre kontoer trekkes ikke fra
  brukskontoen. Har hver av dere sin egen brukskonto, får hver sitt kort, og
  kortene følger personfilteret. Hver konto har en type som kan endres:
  **brukskonto** (der pengene til mat og forbruk står, med «Igjen til neste
  utbetaling»), **regningskonto** (regninger trekkes herfra, og «Overføringer og
  avsetning» viser hva som skal dit) eller **sparekonto** (buffer, sparemål,
  mikrosparing, aksjer). Et sparemål kan knyttes til sparekontoen det står på,
  og mikrosparingen går til en sparekonto. Hver konto kan ha kontonummer. Det
  vises som 1234.56.78901, kontrollsifferet sjekkes så skrivefeil oppdages, og ⧉
  kopierer det. Nummeret står også ved kontoen i «Overføringer og avsetning», så
  det er lett å lime inn i nettbanken. Navnet avslører ofte typen: står en
  brukskonto med et navn som «SMÅSPARING», «BUFFER» eller «FORSIKRING», foreslår
  appen sparekonto eller regningskonto, både i «Igjen til neste utbetaling» og
  under *Oppsett → Kontoer*. Du krysser av og trykker **Bruk** (kan angres), og
  kontoer du lar stå som brukskonto, blir ikke foreslått igjen. En ny konto får
  typen forhåndsvalgt ut fra navnet. Forslagene kan skrus av under *Oppsett →
  Funksjoner*. En konto kan **skjules** (*Oppsett → Kontoer → Skjul*). Den
  finnes fortsatt, men vises ikke i «Igjen til neste utbetaling» eller i
  valglistene, med mindre en post allerede bruker den. Linja med ubrukte
  brukskontoer i «Igjen til neste utbetaling» tilbyr å skjule alle som ikke er
  brukt til noe (ingen poster, kort, sparemål, saldo eller kjøp de siste 90
  dagene).
- **Sjekkliste på lønningsdagen:** når en inntekt er kommet (dagen den kommer og
  fem dager etter), står overføringene øverst på Oversikt: hver regningskonto
  med beløpet fra «Overføringer og avsetning», store regninger som skal settes
  av, og sparemål med et månedsbeløp. Kommer det flere utbetalinger i måneden,
  får hver sin andel av månedens inntekt (`paydayShare`): AAP annenhver uke gir
  halvparten, eller en tredjedel i en måned med tre. Øremerket inntekt gir ingen
  liste og telles ikke med. Trykk på kontonummeret for å kopiere det, og huk av
  etter hvert. **Overfør fra sjekklisten** kan slås av under *Oppsett →
  Funksjoner* (`transfers`); da er listen bare til avkrysning, og
  `sb1Transfer` sender ingenting. Med SpareBank 1 koblet til på enheten har
  hver rad knappen **Overfør** (`js/transfer.js`): etter en bekreftelse med
  beløp og begge kontoer går overføringen mellom egne kontoer gjennom serveren
  til `transfer/debit`, og raden krysses av. Appen prøver aldri på nytt av seg
  selv. Kommer det ikke noe klart svar (ingen kontakt, 5xx), står det «Sjekk
  nettbanken» på raden i stedet for knappen. Det som er sendt, lagres i
  `paydaylist:<dato>.sent` uten angresteg, så «Angre» ikke kan få knappen
  tilbake. Klienten i SpareBank 1s utviklerportal må ha tilgang til
  overføringer. Kortet forsvinner når alt er overført, eller med «Ikke nå».
  Avkryssingen synkes mellom enhetene, og funksjonen kan slås av under *Oppsett
  → Funksjoner*.
- **Dekker regningskontoen?** Under *Overføringer og avsetning* har hver
  regningskonto et saldofelt (bankimporten fyller det også). Appen trekker fra
  regningene som trekkes før neste lønning og legger til overføringene du har
  huket av på lønningsdagen. Rekker ikke pengene, står det under *Snart*
  («REGNING mangler 640 kr før 20. des.») med forslag om hvilken brukskonto du
  kan ta fra. «Har overført» oppdaterer begge saldoene og kan angres.
- **Uvanlige trekk:** bankimporten viser regninger som er langt over det vanlige
  for posten (minst 1,5 ganger og 300 kr mer enn medianen av de siste tre
  månedene, eller budsjettet) og samme trekk to ganger innen tre dager. Det ene
  dobbelttrekket kan ignoreres med ett trykk, og da blir det heller ikke tatt
  som en prisendring. På *Måned* får en slik regning merket «Uvanlig høyt –
  vanligvis ca. 1 200 kr».
- **Lån og gjeld** (*Spar*, kan slås av under Funksjoner): restgjeld, nominell
  rente, siste termin, annuitet eller serie, termingebyr og eventuelt
  opprinnelig lånebeløp (tabellen `loans`, synket). `js/loans.js` regner ut
  nedbetalingsplanen (testet i `tests/loans.test.mjs`): terminbeløpet, når lånet
  er nedbetalt, renter og gebyrer som gjenstår, og hvor mye som er betalt ned
  (med fremdriftslinje). Restgjelden er den du skrev inn, rullet fram måned for
  måned som om terminene er betalt (vises med ≈). «Hva om du betaler ekstra?»
  viser ny sluttdato, hvor mye tidligere og hvor mye som spares i renter og
  gebyrer, for et ekstra beløp per måned og/eller et engangsbeløp (terminbeløpet
  holdes, så lånet blir kortere). Lånet kan kobles til regningsposten det
  trekkes som, eller lage en ny («Lån», autotrekk), og kortet tilbyr å sette
  posten til terminbeløpet når de ikke stemmer. Med flere lån står gjelden i alt
  nederst.
- **Formue over tid** (*Spar*, kan slås av under Funksjoner): saldoen på
  sparekontoene (som i kortet Sparekontoer) pluss eiendeler (tabellen `assets`:
  navn og verdi, lagt inn og endret i kortet) minus restgjelden på lånene. Appen
  lagrer ett øyeblikksbilde per måned (innstillingen `worth:<måned>`, uten
  angresteg, bare når tallene endrer seg), og kortet viser formuen nå, endringen
  siden forrige måned og på et år, en kurve over de siste 24 månedene (punktene
  står etter dato, så hull i bildene vises), og tallene som tabell.
  `js/worth.js`.
- **Sparemål i takt med fristen:** et sparemål med frist får beløpet som trengs
  per måned for å nå det, regnet ut på nytt hver måned. Ligger du foran, går
  beløpet ned, og ligger du etter, går det opp. Det er dette beløpet som står i
  sjekklisten på lønningsdagen og i «etter sparemål» på Oversikt. Avviker det
  fra beløpet du har satt, får målet knappen «Bruk 2 000 kr/mnd».
- **Påminnelse om bankimport:** når du har importert fra banken én gang, minner
  *Snart* deg på det når det er over ti dager siden sist, eller når lønna er
  kommet etter siste import. Trykk på raden, så åpnes filvelgeren. Hentes alle
  brukskontoene du ser fra banken (bankkobling), kommer ikke påminnelsen, og det
  er bare import fra fil som teller som «sist». Månedsavslutningen krysser av
  «Bankimport kjørt» selv når importen dekker slutten av måneden.
- **Alle utgifter, enkelt:** under *Poster* kan du bytte fra «Etter kategori»
  til én liste over alle utgiftene, med de største øverst. Toppen viser hva
  utgiftene koster i måneden og i året, og hvor mye som er faste og hvor mye som
  varierer. Hver rad viser snittet per måned, en stolpe og hvor stor andel det
  er. Valget huskes på enheten.
- **Rydd opp** (*Oppsett*, `js/cleanup.js`): fire lister over det som kan
  henge igjen fra tidligere versjoner. *Bankregler* (`import_rules` uten
  prefiks, gruppert per banktekst med reglene per konto) med ny post eller
  sletting (`Store.deleteImportRule`); regler til en slettet eller oppsagt
  post står først, og listen kan søkes i. *Beløp du har skrevet inn* er
  måneder fra startmåneden der et beløp i `actuals` overstyrer et annet beløp
  fra fakturaer eller banken. *Poster uten aktivitet* er månedlige poster uten
  faktura, banktransaksjon eller kjøp de siste tre månedene, når banken har
  transaksjoner så langt tilbake; nye og nettopp endrede poster og poster du
  har valgt å beholde (`cleanup_keep`) er ikke med. *Mulige duplikater* er
  poster av samme slag med nesten samme navn (bare bokstaver, én bokstav fra
  hverandre eller det ene inni det andre); «Ikke duplikater» lagres i
  `cleanup_notdup`, og «Slå sammen …» slår dem sammen (se under). Søket i bankreglene tegner bare listen på nytt, ikke
  feltet, så det beholder fokus (og vim-tastene tar ikke bokstavene).
  *Kjøp fra kortlinjen* vises bare når det finnes noen: bankkjøp der
  SpareBank 1 bare ga kortlinjen («3270 10.12 NOK 181.40 REMA 1000 GRORUD
  1.0000»). Før v177 ble regelen for alle disse «. nok .», så de havnet på
  samme post. Hvert kjøp kan flyttes (`Store.setPurchaseItem`, bare til
  forbruksposter) eller slettes, og «Resten ser riktig ut» lagrer resten i
  `cleanup_card_ok`.
- **Slå sammen poster** (⋯-menyen «Slå sammen med …», eller «Slå sammen …»
  under *Mulige duplikater*, `Store.mergeItems`): kjøp, banktransaksjoner,
  fakturaer, bankregler, lån og øremerking flyttes til posten som beholdes.
  Beløp skrevet inn i samme måned legges sammen, og den andre posten slettes,
  i ett angresteg. Poster av ulikt slag (inntekt og utgift), og en privat og
  en delt post, kan ikke slås sammen.
- **Hvorfor Bankkobling ikke henter** (`bankNoFeedsText`): er kontoene valgt
  av en annen person enn «Hvem er du» på enheten, eller på en annen enhet som
  denne ikke er logget inn som, står det i stedet for «Ingen kontoer valgt».
- **Kortlinjen fra SpareBank 1** (`cardText` i `js/bankimport.js`): kortnummer,
  dato, valuta, beløp og kurs tas bort før regelen lages, så hver butikk får
  sin egen («rema grorud», «entur app»), og kjøpet får butikknavnet. Lagrede
  id-er (`bankTxId` og kjøp fra banken) bruker fortsatt den gamle lesingen
  (`bankIdPattern`), så ingenting tas inn to ganger. Regler laget av
  kortlinjen alene («. nok .») slettes når appen åpnes. Et kortkjøp hos
  Revolut regnes som overføring til egen konto når en Revolut-konto er i
  appen (`isRevolutTopUp`), fordi det du bruker, hentes fra Revolut.
- **Startmåned** (*Oppsett → Startmåned*, eller «Få tallene på plass» på
  Oversikt): måneder før du begynte telles ikke i året og får ingen
  månedsavslutning. Ingenting slettes.
- **Ventet resultat:** måneden du er i viser hva den ventes å ende på. Ført
  beløp brukes når det finnes, ellers budsjettet. Forbruk teller minst
  budsjettet. Det som er ført så langt står under. Tidligere måneder viser bare
  det som er ført, og sier fra hvis beløp mangler.
- **Usikkert beløp:** kryss av «Beløpet er ikke bekreftet» på en post du ikke
  har ekte tall for ennå. Den vises med «≈» og teller fortsatt med.
  Eksempelpostene er merket fra start.
- **Kom i gang:** en tom app viser et velkomstkort. «Kom i gang» spør om
  inntekt, faste utgifter og saldo i fire korte steg. Ingenting lagres før siste
  steg, og ett «Angre» fjerner alt. «Jeg har data i Dropbox» er for en ny enhet.
- **Brukermanual** (*Oppsett → Hjelp → Brukermanual*): alt appen kan, i lukkede
  avsnitt per tema, med søk.
- **Beskyttelse mot spam** når en husstand lages: med Cloudflare Turnstile
  sender appen et token (`X-Turnstile`) med opplastingen som lager husstanden,
  og serveren sjekker det med siteverify (handling `household`, vertsnavn fra
  `TURNSTILE_HOSTNAMES`) før husstanden opprettes. Oppdateringer av en husstand
  som finnes, sjekkes ikke. Alt er av til det slås på, i denne rekkefølgen: lag
  en Turnstile-widget for `aleksejunas.github.io` i Cloudflare, sett
  nettstedsnøkkelen i `TURNSTILE_SITE_KEY` (`js/household.js`) og publiser
  appen, og først da `wrangler secret put TURNSTILE_SECRET` og
  `wrangler deploy`. Settes hemmeligheten først, kan ingen lage husstander.
  Test: `node tests/worker-turnstile.test.mjs`.
- **Lås private poster med passord** (*Oppsett → Personer*, `js/seal.js`): navn,
  kategori og underkategori på en persons private poster; butikk, linjer og
  bilde på kjøpene på dem (og kjøp med `private_person`); motpart, tekst og KID
  på betalinger, og kreditor, fakturanr., KID og del på fakturaer; bankteksten
  i reglene (`import_rules.pattern`); og `bankseen:<konto>` for personens
  private kontoer. Alt krypteres med en nøkkel fra passordet
  (PBKDF2-SHA256, 600 000 runder → AES-GCM). Det forsegles
  når databasen går ut (`sealBytes`: synk, sikkerhetskopi i Dropbox, ny
  husstandsnøkkel) og åpnes når den kommer inn (`openBytes`: synk, import,
  gjenoppretting), så resten av appen leser klartekst på eierens enheter. En
  forseglet rad har nøytrale verdier og de ekte i kolonnen `sealed`;
  `updated_at` endres ikke av forseglingen. Innstillingen `privlock:<person>`
  (salt, runder, nøkkel-id og en sjekk) synkes; nøkkelen ligger på enheten
  (IndexedDB, ikke eksporterbar). Beløpene står åpne.
  - **Id-er:** id-er som ellers lages av bankteksten (`bank:…`, betalinger,
    fakturaer, regler), blir `s:` + SHA-256 av en hemmelighet og den vanlige
    id-en (`privId`). Hemmeligheten ligger kryptert i `privlock` (`ids`).
    Rader fra før passordet får ny id når det slås på; de gamle slettes.
  - **Låst enhet:** kontoer med forseglet `bankseen` hentes ikke fra banken
    før passordet er skrevet, ellers ville alt blitt ført på nytt.
  - **Ikke skjult:** id-ene til rader fra før passordet (de andre har dem
    allerede), og kjøp fra en felles konto.
  - **Test:** Puppeteer med tre enheter, og SHA-256 mot WebCrypto.
- **Personvern** (*Oppsett → Hjelp → Personvern*): personvernerklæringen, i
  `js/privacy.js`. Hold den i takt med koden: sender en ny funksjon data et nytt
  sted, skal det stå der. Husstanden kan slettes fra serveren under *Administrer
  husstanden* (`DELETE /h/:id`).
- **Hva er nytt** (*Oppsett → Hjelp → Hva er nytt*): etter en oppdatering vises
  «Nytt i Draupnir» én gang per versjon på hver enhet, med det som er endret
  siden sist enheten så vinduet (`WHATS_NEW` i `js/whatsnew.js`, versjonen er
  den i `sw.js`; husket i `localStorage`). En helt ny, tom app viser ikke
  vinduet, og det venter til applåsen er låst opp. Hver versjon med endringer
  folk merker, får en kort oppføring der.
- **Omvisning** (*Oppsett → Hjelp → Vis meg rundt*): sju korte stopp som viser
  hva som er hvor. Den endrer ingen data. Piltaster og Esc virker.
- **Få tallene på plass:** en liste øverst på Oversikt til startmåned, en
  inntekt med dag, saldo og usikre beløp er på plass. Usikre beløp står med de
  største først; rett tallet og trykk «Stemmer». Står en månedlig post på 0 kr,
  er feltet fylt ut med det den faktisk har kostet de siste seks månedene
  (fakturaer, banken og kjøp, ikke det du har skrevet inn), med hvor tallet
  kommer fra («166 kr fra fakturaen for november 2026», eller «snitt av 3
  måneder»). Kan skjules, og slås av under
  *Oppsett → Funksjoner*.
- **Saldo på sparekontoer:** under *Spar* skriver du inn hva som står på hver
  sparekonto (bankimporten fyller det også). Beløp du fører på kontoens sparemål
  etterpå, legges til og merkes med «≈». Kortet viser summen, hvor mye som hører
  til mål, og hvor mye som er ledig. Skjulte kontoer er ikke med.
- **Overføringer og avsetning:** viser hvor mye som skal overføres til hver
  regningskonto hver måned. Kvartals- og årsregninger (for eksempel
  bilforsikringen i januar) får et fast beløp i måneden, og appen viser hvor mye
  som bør stå på kontoen nå, med en stolpe per regning. Står de store regningene
  på brukskontoen, vises de som «Store regninger», som du kan spare til på en
  egen konto. Engangsutgifter fram i tid får «X kr/mnd fram til» datoen.
- **Søk** (*⌕ Søk* i menyen, `Ctrl-K`, eller `/` med vim-taster): søk i kjøp
  (butikk, post, kategori), varene fra kvitteringene, poster og beløp. Alle
  ordene må finnes, og et tall finner beløpet. Toppen viser antall kjøp og
  summen (treff på varer telles med varens pris), og treffene står nyeste først,
  per år. Trykk for å åpne kjøpet eller posten. Andres private poster er ikke
  med.
- **Kjøp (mat og annet forbruk):** trykk den runde **+**-knappen nederst til
  høyre, skriv beløpet og trykk Enter. Matposten er valgt på forhånd, og de
  andre ligger som knapper rett under, mest brukt først. Bare poster for vanlig
  forbruk står der: varierende poster uten forfallsdato som ikke betales med
  autotrekk eller eFaktura og ikke er abonnementer. Regninger kan ikke velges i
  kjøpsarket. Butikk og dato er valgfritt, og appen husker hvilken post en
  butikk hører til. Én handel kan deles på flere poster. Kjøpene på en post blir
  postens faktiske beløp for måneden. *Måned* viser «brukt 3 200 av 8 000 kr»
  med listen over kjøpene, og Oversikt har kortet **Forbruk denne måneden** med
  hva som er igjen og omtrent hvor mye det blir per dag. Med bryteren **Uke**
  viser kortet i stedet hva som er igjen *denne uka*: det som var igjen av
  månedens budsjett på mandag, fordelt på dagene ut måneden. Månedstallet står
  under. Valget synkes mellom enhetene. Kjøp ført etter at du skrev inn saldoen,
  trekkes fra «Igjen til neste utbetaling». Under **Betalt med** velger du
  kortet (fra *Oppsett → Kontoer → Bankkort*) eller kontoen. Et kjøp med kort
  føres på kontoen kortet trekker fra, og enheten husker hva du brukte sist. Har
  du en matpost som ikke kan ta imot kjøp (for eksempel en som går hver uke),
  sier arket fra hvilken og hvorfor. Mat er det vanligste kjøpet, så matposten
  står alltid først og er valgt på forhånd. Finnes det ingen post for mat,
  foreslår kjøpsarket «Mat og dagligvarer» med et anslått budsjett (4 000 kr i
  måneden per person). Den legges til i budsjettet først når du trykker.
- **Penger til noen som handler for deg** (forskudd, `js/advance.js`): 350 kr
  til sønnen, som handler mat for 170 kr og har 180 kr igjen.
  - Bare kjøpene teller på postene. De er vanlige kjøp med
    `purchases.advance_id`. Pengene ut og det som kommer tilbake, teller ikke.
  - Tabellen `advances` har det som ble gitt. `advance_moves` har det som kom
    tilbake: `back` på konto, `cash` kontant, eller `paid` når du betalte dem
    det de la ut selv (negativt). Resten er gitt − kjøp − det som er flyttet.
  - Banken: en utgående transaksjon med samme beløp innen ±4 dager knyttes til
    et forskudd som mangler en, og en inngående fra samme motpart (høyst
    resten, innen 30 dager) blir `back`. Begge får `"f"` i `bankseen`, med
    forskuddets id i `f`.
  - I «Til godkjenning» og bankimporten heter valget «Penger til noen som
    handler for meg …», og i kjøpsarket under **Betalt med**.
  - Navnet kommer fra teksten på overføringen; det endres ved å trykke på det
    i kortets overskrift (`nameInput`, `Store.saveAdvance`).
  - En ny overføring til en motpart med et åpent forskudd (innen 14 dager)
    foreslås som «Mer til …» på det, ikke som et nytt.
  - En kvittering erstatter et kjøp på forskuddet som er skrevet inn for hånd,
    med samme sum. Kortet på Oversikt har «Fått kontant», «Får beholde» (et
    kjøp på en post du velger) og «Betalt kontant».
  - Fra en privat konto ser bare eieren forskuddet, og med passord krypteres
    navn og motpart. Test: `tests/advance.test.mjs` og Puppeteer.
- **Kvitteringer:** trykk kameraknappen og ta bilde av kvitteringen, eller trykk
  bildeknappen over og velg et skjermbilde av en digital kvittering. Claude
  Haiku 5.5 leser butikk, dato og varer og deler kjøpet på postene dine, så du
  bare ser over og trykker «Lagre». Claude ser alle utgiftspostene dine, både
  forbruk og regninger/abonnementer, og legger en kvittering for et abonnement
  (for eksempel Momentum Dash) på abonnementsposten, aldri på mat. Passer ingen
  post, foreslår den en ny («Opprett «Momentum Dash» (Abonnement)») som lages
  med ett trykk, med beløpet og kortet fra kvitteringen. Claude velger post ut
  fra hva varen er, ikke butikken: spylervæske fra Rema går ikke på mat. Finner
  den ingen post for en vare, gjetter ikke appen. Varen står med «ingen post
  passer», sammen med forslaget til ny post (for eksempel «Bil – forbruk»), og
  «Lagre» venter til hver vare har en post. Valget huskes for varen til neste
  gang. Butikken læres bare fra kjøp ført for hånd. Kortet på kvitteringen
  («Regninger ··7580») velges under «Betalt med» når navnet stemmer med et av
  kortene dine. Varene ligger under hver post, og flytter du en vare til en
  annen post, husker appen det til neste kvittering. Hver vare merkes også med
  hva slags vare det er, hvis den er godteri, snacks, brus og energidrikk,
  alkohol, snus og tobakk eller ferdigmat. Merket endrer ikke
  budsjettet, men gir oversikten «Kos og småkjøp». Et feil merke retter du i
  listen over varer, og appen husker det. Lesingen krever en egen API-nøkkel fra
  Anthropic (*Oppsett → Lese kvitteringer*). Nøkkelen lagres bare på enheten, og
  en kvittering koster rundt 1 øre. Kvitteringer som PDF (fra e-post eller
  nettbutikker) leses også: velg PDF-en med bildeknappen eller del den til
  appen. Claude leser PDF-en direkte, og i Dropbox lagres den som PDF. En
  faktura eller et abonnement får datoen pengene trekkes (forfallsdato eller
  trekkdato), ikke fakturadatoen. Ser Claude at det er en faktura (eFaktura,
  AvtaleGiro, giro), viser kjøpsarket «Legg inn som faktura», som sender filen
  videre til fakturaleseren (`renderPurchaseInvoiceOffer`), så den havner på
  regningen sin i stedet for som et kjøp. På
  Android kan du også dele et skjermbilde eller en PDF rett til appen (*Del →
  Draupnir*), eller holde inne app-ikonet og velge **Ny kvittering**. Delte
  bilder venter i en kø på enheten til du har godkjent dem, og kortet **Snart**
  viser hvor mange som venter. Er Dropbox tilkoblet, lagres bildet av
  kvitteringer fra 1 000 kr (kan endres) i
  `Apps/draupnir/kvitteringer/ÅÅÅÅ-MM/`, og kjøpet får knappen «Vis kvittering».
  Det er nyttig for garanti og reklamasjon.
- **Regning fra faktura:** trykk *Faktura* under *Poster* og velg et skjermbilde
  eller en PDF av en faktura eller en purring. Claude leser avsender,
  totalbeløp, forfall, kontonummer, KID og én linje per faktura dokumentet
  gjelder (fakturanummer, periode, forfall, beløp), og hvor sikker den er på
  hvert felt (usikre felt merkes ⚠). Hver faktura lagres (tabellen `invoices`)
  og føres i sin egen måned, så en purring for september og oktober på 422 kr
  blir 211 kr i hver måned. En periode over flere måneder (en mobilregning med
  forrige måneds kjøp og denne måneds abonnement) føres i forfallsmåneden.
  Beløpet for regningen i en måned blir summen av
  fakturaene, og erstatter det som var ført der fra før; dialogen viser
  «allerede ført X → erstattes med Y». Samme faktura kjennes igjen på kreditor
  (kontonummeret) og fakturanummer, på giroens KID, eller på samme periode og
  beløp, og føres ikke to ganger. En purring for fakturaer du har, fyller bare
  inn det som manglet, og det samme dokumentet lest to ganger avvises, men
  bare mens fakturaene fra det finnes (en slettet faktura kan leses igjen).
  Har posten Claude foreslår, fakturaer fra en annen kreditor, er «Ny regning»
  valgt, og posten gir en advarsel hvis du velger den (`otherSender`). Datoene
  vises med år, «Forfalt» i rødt når forfallet er passert, og «Snarest» for en
  purring uten egen forfallsdato. Kontonummer og KID vises gruppert og kopieres
  uten mellomrom. «Ny regning …» lager posten (eFaktura, trekkdag fra
  forfallet), fører fakturaene på den og åpner den. Navnet kan rettes i
  dialogen, med et kort forslag (`shortBillName` fjerner polisenumre og
  «inkl. …»), og «Nye poster betales fra» setter kontoen på alle nye poster
  (`invoiceAccountGuess` foreslår kontoen til en post i samme kategori, ellers
  hovedbrukskontoen). Det gjelder også hver «Ny regning» under *Fordeling på
  postene*. Alt kan angres. Bruker den
  samme API-nøkkelen som kvitteringene. Logikken testes med
  `node tests/invoice.test.mjs` (eksempelsvar fra Claude i
  `tests/fixtures/invoices/`).
- **Én faktura på flere poster, og autotrekk:** Claude leser også hva en faktura
  består av (`parts`: tekst, beløp og post per del, for eksempel forsikringer
  per type, eller abonnementet og Strex-kjøp som EasyPark på en mobilregning)
  og om den trekkes automatisk (`autopay`: AvtaleGiro, autotrekk). En
  faktura med minst to deler fordeles: dialogen viser *Fordeling på postene* med
  posten Claude foreslo (kan endres, eller «Ny regning», som får kategorien til
  de andre delene), og hver del lagres som en egen rad i `invoices` med sin
  post, mens kolonnen `doc` binder delene sammen (id `doc#post`, to deler på
  samme post blir én rad, og det delene ikke går opp i, føres på den første).
  Som faktura regnes delene som én (`invoiceDocs`): samme faktura lest igjen,
  purringer og betalingslisten kjenner den igjen på summen, og en bankbetaling
  kobles bare når den betaler alle delene. Først kreves nøyaktig sum, så
  godtas inntil `INVOICE_ROUNDING` (2 kr) avvik, siden banken runder øre og
  delene rundes hver for seg. Under *Fakturaer* på posten står «Del
  av faktura … Også: …», og Merk betalt, Ikke betalt og sletting gjelder hele
  fakturaen. Med autotrekk lagres `autopay`, poster uten betalingsmåte får
  Autotrekk (nye poster også), betalingslisten legger fakturaen under *Trekkes
  automatisk* (ikke med i det som skal betales), og en forfalt, ubetalt faktura
  gir «trekket er ikke kommet» i Snart. *Før på budsjettet* i betalingslisten
  har «Fordel som på fakturaen».
- **Minstebeløp på kredittkortfakturaer:** Claude leser `min_amount` når
  dokumentet har et minstebeløp. Fakturavinduet viser det og spør «Hva betaler
  du?»: hele beløpet eller minstebeløpet. Valget blir fakturaens beløp og
  beløpet på en ny regning. Et beløp du retter i vinduet, brukes nå også på den
  nye regningen, og teksten om hva som lages, bruker navnet du har skrevet.
- **Betalingsliste fra mange fakturaer:** velg flere filer under *Faktura*.
  Claude leser dem (tre om gangen, med dokumentdato), og appen kjenner igjen
  fakturaene på tvers av giroer og purringer (samme regler som én og én). Hver
  åpen faktura betales én gang: med den nyeste purringen fra kreditoren som har
  den, ellers med sin egen giro. En faktura som mangler i kreditorens nyeste
  purring, selv om den forfalt før den, regnes som trolig betalt, og fakturaer
  appen vet er betalt (koblet til bankbetalinger) tas ikke med; en purring som
  også gjelder en betalt faktura, vises med det som faktisk gjenstår. Listen
  viser beløp, forfall («Snarest» for purringer uten egen dato, «Forfalt» i
  rødt), KID og kontonummer med «Kopier», hva hver betaling dekker, og under
  *Trenger ikke betales* hvorfor resten kan droppes. Samme fil to ganger telles
  én gang, og filer som ikke kunne leses, listes. *Før på budsjettet* fører alt
  på regningen du velger per kreditor (eller en ny), hver faktura i sin måned,
  uten duplikater, og kobler bankbetalinger som nå går opp. Logikken er
  `paymentList` i `js/invoice.js`, testet i `tests/invoice.test.mjs`.
- **Fakturaer og betalinger:** månedsbeløpet for en post regnes ut når det leses
  (`js/amounts.js`), i stedet for å lagres av den som skrev sist: et beløp
  skrevet inn for hånd (tabellen `actuals`) vinner, ellers summen av månedens
  fakturaer, ellers bankbetalingene i måneden som ikke betaler en faktura
  (tabellene `transactions` og `allocations`). Måned viser kilden («fra
  fakturaer», «fra banken»), og «Overstyrt · bruk beregnet» fjerner et
  innskrevet beløp. En betaling kobles til fakturaer av seg selv bare når den
  går nøyaktig opp: en KID i betalingen (i teksten, eller i feltene
  `kidOrMessage` og `melding` fra SpareBank 1 og `remittance_information` fra
  Enable Banking) er en av fakturaenes KID-er (giroens eller en purrings), eller
  betalingen gikk til kreditorens kontonummer, og beløpet er lik det som
  gjenstår på de eldste ubetalte. En betaling som går opp, får også fakturaens
  post når den hentes. Alt annet står under «Betalinger uten faktura» (Snart og
  fakturalisten på posten), der du velger fordelingen selv; den blir da stående,
  også når banken hentes på nytt. Under *Fakturaer* i redigeringsdialogen står
  hver faktura som Ubetalt, Delvis betalt, Forfalt eller Betalt, med
  betalingene som dekker den, og «Merk betalt», «Ikke betalt» og sletting.
  Status vises også som farge, både på merket og som en stripe til venstre:
  grønn er betalt, oransje er ubetalt eller delvis betalt, og rød er forfalt.
  «Merk betalt» er en grønn knapp på det som gjenstår, og «Ikke betalt» er
  dempet og stiplet på det som er betalt.
  Forfalte, ubetalte
  fakturaer vises i Snart. Ved oppdateringen ble bankens transaksjoner for
  regninger og inntekter som fortsatt lå i `bankseen`, flyttet inn i
  `transactions`, og et lagret månedsbeløp ble fjernet bare der det var det
  samme som disse transaksjonene, eller måneden har fakturaer; alt annet står
  som innskrevet. Testene: `node tests/invoice.test.mjs`.
- **Spar-fanen** samler det som har med sparing å gjøre:
  - **Sparemål:** for eksempel en buffer eller en ferie, med mål, hvor mye som
    er spart og hvor mye du setter av i måneden. Appen viser når du når målet,
    eller hva som trengs per måned for å nå det innen en dato (oransje hvis du
    ligger etter). «Sett inn» legger til et innskudd, og målet viser de siste
    innskuddene. *Til overs* på Oversikt viser hva som er igjen etter
    sparemålene.
  - **Spareforslag:** med fersk saldo (høyst tre dager gammel) regner appen ut
    hva du trygt kan sette av nå: det som er igjen til neste utbetaling, minus
    resten av forbruksbudsjettet fram til da (fordelt per dag), minus en buffer
    (500 kr, kan endres). Beløpet rundes ned til nærmeste hundrelapp og fordeles
    på sparemålene, først på dem som ligger etter. «Sett av» fører innskuddene.
    Selve overføringen gjør du i nettbanken. «Ikke nå» skjuler forslaget til
    saldoen oppdateres igjen.
  - **Mikrosparing:** har du mikrosparing i banken (for eksempel SpareBank 1: 5
    kr til en sparekonto per kortkjøp, maks 200 kr per dag), legger du det inn
    her. Appen regner ut beløpet fra kjøpene du fører fra kontoen kortet trekker
    fra, trekker det fra «Igjen til neste utbetaling» og tar med det som går med
    fram til lønning i spareforslaget. Velger du et sparemål, kan du føre det
    som er spart inn på målet med ett trykk. Bankimporten kjenner igjen
    overføringene (tekst med «mikrospar», «småspar» eller navnet på kontoen) og
    hopper over dem. Den finner også ut hvor mye som spares per kortkjøp (og
    taket per dag, hvis det synes i utskriften), og tilbyr å sette opp
    mikrosparingen med det, eller rette oppsettet hvis det ikke stemmer.
  - **Poeng og rekke:** du får poeng for å føre kjøp og kvitteringer innen to
    dager (2, maks 10 per dag), for poster som holdt budsjettet en måned (10),
    for månedsavslutningen (25), for innskudd på sparemål (5, én gang per mål
    per dag) og når et sparemål nås (50). Bankimport gir ikke poeng. Ukesrekka
    teller uker på rad der du har ført noe. Hver fjerde uke gir et frikort (maks
    to) som dekker en uke uten føring, så rekka ikke ryker. Merker for
    milepæler, og en liten konfettifeiring når du når noe.
  - **Premier:** egne belønninger med en pris i poeng, for eksempel kino eller
    takeaway. «Ta ut» trekker poengene. En premie kan være til engangsbruk eller
    kunne tas ut flere ganger.
  - **Månedsavslutning:** de ti første dagene i måneden står «Avslutt november»
    i Snart, med hvordan måneden endte («November endte på +11 900 kr · over
    budsjett: Strøm»). Kortet starter med «Slik gikk november»: inn, ut,
    resultatet mot budsjettet og postene som gikk mest over og under (minst 100
    kr). Sjekklisten krysser av det appen kan se selv (kvitteringskø, manglende
    beløp og saldo). Bankimport og avsetninger krysser du av selv, og du kan
    fullføre uten at alt er krysset av. Ubrukt budsjett på varierende poster
    (aldri mer enn det som faktisk var til overs) deles med en glidebryter
    mellom kos og sparing på et sparemål. Et tredje valg er å ta det med: kryss
    av poster under «Ta med til desember», så blir det de ikke brukte, ekstra
    budsjett på posten neste måned (innstillingen `carry:<måned>`, lagt til i
    `monthly()`), og bare resten deles mellom kos og sparing. Måned viser «inkl.
    500 kr fra november». Alt angres med avslutningen.
  - **Kos og småkjøp:** hva som går til godteri, snacks, brus, alkohol, snus og
    ferdigmat denne måneden, fordelt på type, sammenlignet med snittet de siste
    månedene, og varene som går igjen (for eksempel «Freia Melkesjokolade · 3
    ganger · 120 kr»). Tallene kommer fra merkene på varene i kvitteringene du
    har tatt bilde av eller delt. Med **Grense for kos** (av som standard, slås
    på under *Oppsett → Funksjoner*) setter du en grense per måned (500 kr til
    du endrer den), ser hvor mye som er igjen, og får 15 poeng for en måned
    under grensen. Kvitteringer lest før merkingen kom, merkes med «Merk dem
    nå»: da sendes bare varenavnene til Claude (ikke bildene), hvert navn én
    gang, og det kan angres.
  - **Finn penger:** abonnementer med sum per måned og år (med «Si opp»),
    prisøkninger det siste året, poster som har gått over eller tydelig under
    budsjett tre måneder på rad, og de største varierende postene. På postene
    som har gått over eller under, setter **Sett til 5 200 kr** budsjettet til
    snittet (rundet til nærmeste hundrelapp) fra denne måneden. Det kan angres,
    og tidligere måneder beholder det gamle budsjettet. Ellers endrer kortet
    ingenting.
- **Øremerkede penger** (setting `earmarks` = { inntekt: regning }): en
  inntekt kan betale én regning («Øremerket til» på inntektsposten). I «Sett
  av» og overføringslisten på lønningsdagen trekkes regningen ned med det
  inntekten gir i måneden (`earmarkedFor`); det som er til overs, blir stående
  på kontoen. «Lag sparemål» gjør resten til et sparemål på samme konto
  (setting `earmarkrest`); `fillRestGoals` setter inn resten hver måned
  inntekten er kommet (hendelse `rest:<mål>:<måned>`, én gang), og målet er
  ikke med i overføringslisten.
- **Hvem skylder hvem** (på *Oversikt* når dere er minst to personer): appen
  holder regnskap med hvem som har betalt for hva.
  - **Felles utgift fra egen konto:** betaler én person en felles utgift fra sin
    egen konto eller sitt eget kort, deles beløpet etter fordelingen, og de
    andre skylder sin del.
  - **Fordeling** («Felles deles» øverst på kortet, setting `owe_split`):
    *Likt*, *Etter inntekt* (hver persons inntektsposter denne måneden, som
    andel av alle; likt til alle har en inntekt med seg som eier) eller *Egen
    fordeling* i prosent. En endring gjelder alt fra startmåneden.
  - **Personlig utgift fra en annens konto:** skyldes i sin helhet.
  - **Felleskonto:** betalt fra en felleskonto, skylder ingen noe.
  - **Hva som teller:** kjøp teller ett og ett. Regninger teller med månedens
    førte beløp. Alt fra og med startmåneden er med.
  - **Gjør opp:** registrerer en betaling (hele eller deler av beløpet), og den
    kan angres.
  - **Hva det kommer av:** viser de siste utgiftene og oppgjørene. Private
    poster vises som «Privat» for de andre.
  - **Ukjent betaler:** felles beløp der appen ikke vet hvilken konto som ble
    brukt, telles ikke, og kortet sier hvor mange det er.
  - **Oppsett:** kontoene må ha eier under *Oppsett → Kontoer*. Funksjonen kan
    slås av under *Funksjoner*.
- **Varsler om regninger** (*Oppsett → Varsler*): et varsel dagen før og samme
  dag som regninger trekkes, samlet i én melding, for eksempel «I morgen: Strøm
  ≈ 1 200 kr, Netflix 129 kr». Regninger med eFaktura merkes «godkjenn». **Lav
  saldo:** en grense for «Igjen til neste utbetaling» (feltet under Varsler,
  innstillingen `low_balance`, synket). Under grensen viser kortet «Under
  grensen din på 1 000 kr», og appen skriver brukskontoene som er under (navn,
  beløp, grense) i den samme filen til service workeren, som viser «Lite igjen
  på Brukskonto» én gang per nytt beløp.
  - **Ingen server:** appen legger de neste fem ukenes regninger i en liten fil
    på telefonen, og Android vekker appen omtrent én gang i døgnet (Periodic
    Background Sync) for å sjekke. Ingenting sendes fra telefonen.
  - **Krav:** appen må være installert på hjemskjermen i Chrome på Android.
    Andre nettlesere (for eksempel Vivaldi) lar ikke appen sjekke i
    bakgrunnen. Der kommer varslene bare når appen åpnes, og *Oppsett →
    Varsler* sier fra om det.
  - **Tidspunkt:** Chrome bestemmer når på døgnet varselet kommer, og bruker du
    appen sjelden, kan det gå lenger mellom hver gang.
  - **Andres poster:** private poster som tilhører andre, varsles ikke.
  - **Test:** «Send testvarsel» viser hvordan det ser ut.
- **Applås** (*Oppsett → Applås*): appen krever PIN-kode før den viser noe, og
  kan også låses opp med fingeravtrykket på telefonen (en passkey som bare
  ligger på telefonen, WebAuthn).
  - **Hold appen åpen:** velg hvor lenge appen holder seg åpen etter at du går
    ut av den: med en gang, 1, 5, 15 eller 60 minutter. Det gjelder også når
    telefonen har lukket appen i mellomtiden. Med «Lås med en gang» låses den
    med en gang du går ut, så appvelgeren ikke viser tallene.
  - **Feil PIN:** etter fem feil må du vente, først 30 sekunder, så lenger.
  - **Endre og slå av:** å endre PIN eller slå av låsen krever PIN-koden.
  - **Lagring:** innstillingene gjelder enheten og synkes ikke.
  - **Begrensning:** låsen stopper den som tar telefonen og åpner appen. Den
    krypterer ikke dataene i nettleseren, det gjør telefonens egen skjermlås.
    Tips: legg Pixel Buds eller klokka inn som pålitelig enhet under Androids
    *Utvid opplåsing*, så holder telefonen seg åpen mens de er i nærheten.
- **Funksjoner** (*Oppsett → Funksjoner*): spareforslag, mikrosparing, poeng,
  premier, feiringer, månedsavslutning, Finn penger, Kos og småkjøp, sjekklisten
  på lønningsdagen, Dekker regningskontoen?, uvanlige trekk, sparemål i takt med
  fristen, påminnelse om bankimport og forslag fra navn og bankimport kan slås
  av hver for seg, og Grense for kos kan slås på. Det som er lagret blir
  liggende, og valget gjelder alle enhetene.
- **Oversikt** per måned med:
  - hva som blir til overs,
  - **Mangler beløp** (oransje) for variable poster som strøm og mobil,
  - fordeling per kategori og per person.
  - **Året** som søylediagram: inntekt og utgifter per måned, med faktiske tall
    for månedene som har startet og budsjett (lysere) for resten. Trykk på en
    måned for å gå dit, eller vis tallene som tabell.
- **Måned:** før inn faktiske beløp. Faste poster fyller seg selv ut, men du kan
  overstyre dem.
- **Valuta** (*Valuta* på posten, kurser og påslag under *Oppsett → Valuta*): et
  abonnement i dollar, euro, pund, svenske eller danske kroner kan være en fast
  post i valutaen, for eksempel $20.
  - **Omregning:** beløpet regnes om med dagens kurs fra Norges Bank (hentes
    høyst én gang i døgnet, åpent API uten nøkkel, ingen data om deg sendes med)
    pluss bankens valutapåslag (1,5 % til du endrer det), og vises med «≈».
  - **Bankimport:** det faktiske kronebeløpet fra utskriften føres.
    Kurssvingninger under 6 % gir ingen prisendring, men en ny pris i valutaen
    (for eksempel $20 → $25) foreslås som prisendring i dollar.
  - **Kvitteringer** i valuta regnes om med kursen på kjøpsdagen, og varene
    beholder valutabeløpet i teksten («Claude Pro ($20)»).
  - **Prisendringer** på en valutapost skrives i valutaen. Valgfeltet kan
    skjules under *Funksjoner*, men poster med valuta regnes fortsatt om.
- **Trend per kategori** (kort på *Oversikt*, lukket til du åpner det): hva hver
  utgiftskategori har kostet de siste 12 månedene, med et lite stolpediagram,
  snitt per hele måned og en pil som sammenligner de siste tre månedene med
  månedene før (↑/↓ i prosent, «stabil» innenfor ±10 %). Trykk på kategorien for
  et stort diagram med snittlinje, beløp per måned, postene og en tabell.
  Måneden du er i er svakere og telles ikke i snittet. Følger personfilteret og
  startmåneden, og kan slås av under *Oppsett → Funksjoner*.
- **Prisendringer:** får du varsel om at for eksempel Disney+ øker prisen,
  legger du inn «fra januar 2027: 149 kr» på posten. Budsjettet bruker den gamle
  prisen fram til da og den nye fra og med den måneden. Oversikten viser hvilke
  økninger som kommer og hva som har økt de siste 12 månedene, i kroner per
  måned og i prosent. Det samme virker for inntekter (for eksempel lønnsøkning):
  de vises for seg som «Endringer i inntekt», og en økning er grønn.
- **Datoer:** hver post kan få dagen i måneden den trekkes (utgifter) eller
  utbetales (inntekter) («siste dag» fungerer også i februar). Kvartals- og
  årsposter får i tillegg måneden de trekkes. **Betalingsplanen** på Oversikt
  viser månedens inn- og utbetalinger i rekkefølge, med en «i dag»-strek, hva
  som gjenstår å betale og hva som kommer inn.
- **Hver uke / annenhver uke:** for inntekter som ikke kommer på fast dato, for
  eksempel en utbetaling annenhver uke. Du velger den første utbetalingen du vil
  føre, og appen regner ut resten. Utbetalinger før den datoen regnes med i
  budsjettet, men dukker ikke opp som «mangler». Noen måneder får du tre
  utbetalinger, og det tar budsjettet for den måneden med. Varierer beløpet fra
  gang til gang, fører du **hver utbetaling for seg**. Den dukker opp i «Mangler
  beløp» den dagen den kommer, og i *Måned* har posten ett felt per utbetaling.
- **Engangsposter:** velg «Én gang» og en dato for ting som kommer bare én gang,
  for eksempel tannlegen, julegaver eller skatteoppgjøret. De teller bare i den
  måneden. Engangsposter som er mer enn to måneder gamle, flyttes ned til
  «Tidligere» under *Poster*.
- **Gjennomgang av abonnementer:** poster i kategorien Abonnement (og andre du
  krysser av for) får hvert halvår spørsmålet «Bruker du fortsatt …?» på
  Oversikt. *Ja, beholder* skyver spørsmålet et halvår fram. *Si opp* lar deg
  velge siste trekk, og etter det teller posten ikke lenger. Du kan også si opp
  fra ⋯-menyen. Oppsagte poster havner under «Tidligere» og kan gjenopptas.
- **Private poster:** under *Oppsett → Personer* velger du hvem enheten
  tilhører. En post som tilhører en person, kan merkes 🔒 privat. På andres
  enheter vises private poster bare som én samlet linje («Privat – Kari: 129
  kr»), slik at husholdningsbudsjettet fortsatt går opp. Dette er diskresjon,
  ikke sikkerhet: databasefilen inneholder alt, og alle kan velge hvem enheten
  «tilhører».
- **Bankkobling** (*Oppsett → Bankkobling*, krever husstand): saldoen hentes fra
  SpareBank 1 når appen åpnes (høyst hver tredje time) eller med *Hent nå*.
  Knappen «↻ hentet 14:32» øverst i «Igjen til neste utbetaling» på Oversikt
  gjør det samme (`bankFetchNow`) og viser når det sist ble hentet. En konto
  uten eget navn i nettbanken kommer med eierens navn fra SpareBank 1; den får
  i stedet bankens kontotype og de siste sifrene («BSU ··4521»,
  `bankAccountName`), og typen etter det (`bankAccountType`: en ukjent konto
  uten penger blir sparekonto). Kontoer som allerede heter som eieren, får
  navnet ved neste henting (`renameOwnerNamedAccounts`); egne navn røres ikke.
  Revolut (Enable Banking) bruker eierens navn på alle kontoene; de heter
  «Revolut NOK» osv. (`ebAccountName`). Listene i Bankkobling er alfabetiske.
  En ny tilkobling finner kontoene fra sist via bankens id eller nummeret i
  koblingen (`linkedAccountFor`), så kort og utenlandske kontoer uten norsk
  kontonummer ikke lages på nytt. Kontoene du velger, hentes av alle enhetene
  dine som er logget inn i banken (`myFeeds`: din `bankfeed`, valgt på denne
  enheten eller med `draupnir-bank-connected:<bank>` satt her), så telefonen
  og PC-en ikke tar kontoene fra hverandre. Hver transaksjon tas bare én gang.
  «Koble fra» tar bare bort kontoene valgt på denne enheten.
- **Utelatte deler:** `replaceChildren`, `append` og `prepend` hopper over
  `null`, `undefined` og `false` (øverst i `js/app.js`), så `cond ? el(…) :
  null` aldri skrives ut som «null». Testen `nonull` går gjennom alle fanene.
- **Tooltips:** knapper med bare et symbol får `title` fra `aria-label`
  (`addTooltip` i `el()` og for knappene i `index.html`). ✕ på en konto i
  Oppsett spør først (`confirmTap`: rød «Slett kontoen?», trykk igjen innen
  fire sekunder) og sletter så, med «Angre» i meldingen.
- **Til godkjenning:** Claude får kontoen utskriften er fra, og hver posts
  beløp og konto (`suggestImportItemsAi`). Prisendring er bare krysset av når
  den er sikker (`sure`: flere måneder, eller innen 25 %), og flytting bare når
  posten er valgt for hånd. Reglene læres per konto (`learnImportRule`,
  `ruleItemFor`: kontoens regel først, så den generelle hvis posten ikke
  betales fra en annen konto).
- **Forfall fra fakturaen:** `occurrencesInMonth` bruker fakturaens forfallsdag
  når posten har en faktura med forfall i måneden (`invoiceDueDays`), ellers
  postens dag. Delene av en faktura uten forfall får dagen en av postene har.
- **Merk betalt før trekket:** finner en bankbetaling ingen åpen faktura, prøver
  `matchBankPayment` de som bare er merket betalt for hånd, og betalingen
  erstatter merket (`manual:`-fordelingen slettes).
- **Kredittkort** er en kontotype (`credit`): fra banken (`b.credit`), og
  foreslått for navn med Mastercard/Visa. Den er ikke med i
  `spendingAccounts()`, men regninger på kortet settes av som på en brukskonto.
  - **Oppsett:** hver person lager en gratis *Personlig klient* på
    developer.sparebank1.no med serverens `…/bank/sb1/callback` som redirect
    URI, limer inn client id og secret og logger inn med BankID. Godtar ikke
    banken adressen, kan `http://localhost:12345/callback` brukes, og adressen
    man ender på limes inn i appen.
  - **Kontoer:** bankens kontoer kobles til appens etter kontonummer, eller blir
    nye kontoer (type ut fra navnet). Hvilken enhet som henter hvilken konto,
    synkes, så en felleskonto hentes bare én gang.
  - **Transaksjoner:** hentes sammen med saldoen. En lært regel (samme butikk
    valgt før) fører dem av seg selv, med *Angre*. Ukjente venter i *Snart* («…
    til godkjenning») og åpner importdialogen. Hva som ble av hver transaksjon,
    huskes i `bankseen:<konto>` (synket, 120 dager), så ingenting telles to
    ganger. Banken kan gi samme transaksjon en ny id ved neste henting, så en
    transaksjon kjennes også igjen på dato, beløp og tekst: av like
    transaksjoner tas aldri flere enn hentingen har (`bankTxSig`), og ekstra
    oppføringer fra før ryddes bort (`bankDropDoubles`). En id banken ikke
    lenger gir, innenfor perioden som er hentet, tas for samme transaksjon
    som en med samme beløp innen tre dager: den flyttes dit, eller fjernes
    hvis den nye allerede er tatt. «Ny post …» i listen lager en post fra
    raden (navn, kategori, eier, og kontoen raden er fra); står navnet til
    noen i husstanden i teksten (`importPersonOf`), foreslås «Fra <navn>»,
    kategori «Bidrag» og den personen som eier, øremerket den største
    regningen på kontoen som beløpet dekker. I «Til godkjenning» fjerner
    «Fjern duplikater» (`bankLikelyDoubles`) ventende rader med samme beløp
    innen tre dager og et ord felles i teksten; en ekte rad som går, tas igjen
    ved neste henting fordi banken fortsatt gir id-en. Penger inn kan også
    føres på en regning, under «Tilbake på en regning» (`refundableItem`,
    `itemFitsTx`, også for lærte regler): i `monthAmounts` trekkes de fra
    månedens beløp, også når fakturaene gir det (Norgespris fra nettselskapet på
    strømregningen). Reserverte kjøp tas når
    de er bokført,
    og egne overføringer, mikrosparing og kvitteringer du allerede har,
    hoppes over.
  - **Hva de andre ser, per konto** (`bankshare:<konto>`, synket): *Alt*,
    *Private kjøp* (kjøpene får `purchases.private_person`, og andre ser dem
    bare som én sum per post og måned i Måned, søk og «Hvem skylder hvem») eller
    *Bare saldo* (ingen transaksjoner). Standard er privat for kontoer med eier
    og alt for felleskontoer. Endres valget, følger kjøp som alt er hentet. Bare
    eieren kan endre det, og bare eieren ser det som venter på godkjenning. En
    kvittering erstatter aldri en annens private bankkjøp.
  - **Begrensninger:** transaksjonene for alle SpareBank 1-kontoene hentes i ett
    kall. Svarer en bank 429 («for mange forespørsler»), lar appen den være til
    `Retry-After` (ellers 15 min), også ved *Hent nå*, og feiler alt, prøver den
    ikke igjen av seg selv før det har gått et kvarter. Får serveren 421 fra
    banken, prøver den på nytt opptil tre ganger.
  - **Revolut** går gjennom Enable Banking (Revolut har ikke API for
    privatpersoner): *Koble til Revolut* → innlogging i Revolut → kontovalg.
    Økten varer opptil 180 dager, og *Snart* varsler en uke før. Valutakontoer
    regnes om med dagens kurs (`js/fx.js`). Krever en Enable Banking-app
    (produksjon, «restricted» ved å koble egne kontoer) med `EB_PRIVATE_KEY` og
    `EB_APP_ID` som Worker-secrets, og `…/bank/eb/callback` som redirect URL.
  - **Sikkerhet:** client secret og tokens lagres kryptert i IndexedDB på
    enheten (AES-GCM med en nøkkel som ikke kan leses ut) og synkes aldri.
    Serveren sender kallene videre og lagrer ingenting.
- **Import fra banken:** last ned kontoutskriften som CSV fra nettbanken (laget
  for SpareBank 1, men kolonnene finnes ut fra overskriftene, så lignende filer
  virker også) og velg den under *Oppsett → Importer fra banken*. Du kan velge
  filene for alle kontoene på én gang: de vises én etter én («Fil 2 av 5 ·
  BUFFER»), og hver kan importeres eller hoppes over. «Avbryt resten» stopper,
  og det som er importert blir liggende. Til slutt kommer én melding, og «Angre»
  der tar bort alle filene. Saldoen etter siste transaksjon kan skrives inn for
  alle kontotyper, også regnings- og sparekontoer. Appen foreslår post for hver
  transaksjon, ut fra det du har valgt før eller ut fra navnet på posten. Du ser
  gjennom og retter før noe lagres. Summen per post og måned blir det faktiske
  beløpet. Filen leses bare på enheten. Transaksjoner på regninger og inntekter
  lagres (tabellen `transactions`: dato, beløp, 80 tegn tekst, kontonummer og en
  KID som hører til en lagret faktura), så månedsbeløpet kan regnes ut og
  betalinger kobles til fakturaer; kjøp blir kjøp. Hvilken tekst som hører til
  hvilken post, læres som før. Kortbetalinger du allerede har ført som kjøp
  (samme beløp innen tre dager), markeres «allerede ført» og hoppes over. Fører
  du kvitteringen etter importen, erstatter den kjøpet fra banken (samme sum,
  bankdato fra tre dager før til fire dager etter kvitteringen), så det ikke
  telles to ganger. På poster som føres kjøp for kjøp, blir transaksjonen et
  nytt kjøp i stedet for å erstatte summen. Har filen kolonnene «Fra konto» og
  «Til konto» (SpareBank 1), finner appen ut hvilken konto utskriften er fra ved
  hjelp av kontonummeret. Er nummeret ikke lagt inn, velger du kontoen øverst i
  dialogen, og nummeret lagres på den. Neste gang kjennes den igjen av seg selv.
  Kjøp fra utskriften føres på den kontoen, og overføringer mellom egne kontoer
  hoppes over. Trekkes en regning fra en annen konto enn den står på i appen,
  foreslår dialogen å flytte posten (avkrysset, kan endres). Alt er ett
  angresteg. Kommer det en inntekt fra samme avsender hver måned, på omtrent
  samme dag og med omtrent samme beløp (minst to måneder i filen), foreslår
  dialogen den som inntektspost, for eksempel «Lønn ACME AS, rundt den 20., 32
  100 kr». Med **Legg til** vet appen når neste utbetaling kommer, og månedens
  innbetalinger føres på posten. På samme måte foreslås **faste trekk** som
  ingen post har: et trekk som kommer én gang i måneden fra samme avsender (for
  eksempel «NETFLIX.COM, fast, rundt den 5., 199 kr» eller «FJORDKRAFT AS,
  varierer, ca. 1 480 kr»). Med **Legg til** blir det en regning med kategori ut
  fra navnet (Abonnement, Forsikring, Bolig, Kommunikasjon eller Faste
  utgifter), og trekkene i filen føres på den. Butikker du handler i flere
  ganger i måneden, blir aldri foreslått. Forslagene kan angres rett i dialogen.
  Trekkes en fast post med en annen pris enn budsjettet (for eksempel Netflix
  149 kr i stedet for 129 kr), foreslår dialogen en **prisendring** fra den
  første måneden med ny pris. Den er avkrysset og lagres med importen, så
  budsjettet stemmer framover. Når kontoen er kjent, viser dialogen også
  regninger på kontoen som skulle vært trukket i perioden filen dekker, men som
  ikke finnes i den («Strøm, 15. nov., 1 000 kr»). Det kan være en glemt
  eFaktura, en avtale som har stoppet, eller en regning som trekkes fra en annen
  konto. De to siste dagene i filen telles ikke med, siden banken kan ligge litt
  etter. Transaksjoner appen ikke kjenner igjen, kan Claude se på (**✨ La Claude
  foreslå poster**, krever API-nøkkelen). Bare dato, tekst og beløp sendes, ikke
  kontonumre. Claude velger post ut fra hva det er («CIRCLE K» blir drivstoff,
  «REMA» blir mat), eller foreslår en ny post som du lager med **Opprett**.
  Forslagene merkes ✨, og valgene læres som vanlige regler, så neste import
  trenger ikke Claude for de samme butikkene.
- **Sikkerhetskopi:** se under.
- **Eksport** til regneark (CSV med én kolonne per måned, kan åpnes i Google
  Sheets og Excel). Du kan også laste ned og importere selve databasefilen.
- **Offline:** appen virker uten nett og synker når nettet er tilbake. Appens
  filer kommer alltid fra samme versjon. En ny versjon lastes ned i sin helhet i
  bakgrunnen, og appen laster seg inn på nytt når den er klar (men ikke midt i
  noe du holder på med).

### Farger

| Farge | Betyr |
|---|---|
| Teal | Inntekt |
| Blå | Fast utgift |
| Gul | Variabel post |
| Oransje | Mangler beløp |
| Fiolett | Inneværende måned / valgt rad med tastatur |
| Grønn / rød | Pluss / minus |

## Sikkerhetskopi og nødkopi

Draupnir passer på dataene i flere lag:

1. **Daglig kopi.** Første gang appen åpnes eller synkes hver dag, lagres en
   kopi både på enheten (IndexedDB) og i Dropbox (`Apps/draupnir/backups/`).
2. **Oppbevaring.** Alle kopier fra de siste 14 dagene beholdes. I tillegg
   beholdes den første kopien i hver måned i 6 eller 12 måneder, 2 eller 5 år,
   eller for alltid. Dette velger du under *Oppsett → Sikkerhetskopi*.
3. **Nødkopi.** Den røde knappen tar en kopi med en gang, her og i Dropbox, og
   laster ned databasefilen til enheten. Da har du dataene utenfor både
   nettleseren og Dropbox.
4. **Gjenoppretting.** Velg en kopi og trykk *Gjenopprett*.
   - Appen synker først, tar så en kopi av slik det er nå (merket «før
     gjenoppretting»), og setter tilbake kopien.
   - Gjenopprettingen gjelder alle enhetene ved neste synk.
   - Ombestemmer du deg, gjenoppretter du bare kopien merket «før
     gjenoppretting».
5. **Dropbox sin egen versjonshistorikk.** Dropbox tar vare på tidligere
   versjoner av `draupnir.sqlite` i 30 dager eller mer, avhengig av
   abonnementet.

Kopiene er vanlige SQLite-filer. De kan åpnes med `sqlite3` eller importeres med
*Importer databasefil*.

## Navigering

**Med trykk og mus** bruker du fanene nederst på mobil eller i sidemenyen på PC,
pilene ‹ › for å bytte måned, og trykker på en rad for å redigere den. Dette er
standard.

**Rekkefølge:** kontoer, kort, sparemål, lån, eiendeler, personer, kategorier
og poster står alfabetisk i norsk rekkefølge, med Æ, Ø og Å til slutt og
«Konto 2» før «Konto 10» (`nbCompare` og `byName` i js/db.js). Kontoene står
fortsatt gruppert etter type. Nedtrekksmenyene for poster er gruppert etter
kategori (`itemOptgroups`). Hovedbrukskontoen, der poster uten konto trekkes
og nye kjøp føres, er fortsatt den som ble lagt inn først (`spendingByAge`),
ikke den første alfabetisk.

Lister med beløp har bryteren «Sorter» (`sortToggle` og `sortedBy`). Valget
huskes på enheten (`draupnir-sort:<liste>`):

- Sparekontoene: navn eller mest penger.
- Lønningskortet: navn eller mest igjen.
- Oppsett → Kontoer: navn eller saldo, som også vises.
- Sparemål: navn, nærmest målet eller mest spart.
- Lån: navn eller mest gjeld.
- Poster: beløp eller navn.

Det som er ukjent, havner sist.

**Med vim-taster** er alt dette tilgjengelig fra tastaturet. Slå det på under
*Oppsett → Tastatur*. Innstillingen gjelder bare den enheten du slår den på, så
den forstyrrer ingen andre. Trykk `?` for å se alle hurtigtastene.

| Tast | Handling |
|---|---|
| `j` / `k` | ned / opp i samme kolonne |
| `h` / `l` | kolonnen til venstre / høyre |
| `gg` / `G` | første / siste rad |
| `Ctrl-d` / `Ctrl-u` | 8 rader ned / opp |
| `H` / `L` eller `[` / `]` | forrige / neste måned |
| `t` | denne måneden |
| `1` `2` `3`, `gt` / `gT` | bytt fane |
| `go` `gm` `gp` | gå til Oversikt, Måned, Poster |
| `p` | bytt person i filteret |
| `i` / `Enter` | skriv beløp, eller åpne raden |
| `Esc` | ut av feltet (lagrer) |
| `e` | rediger post |
| `o` / `O` | ny post i samme kategori / ny post |
| `dd`, `u` | slett post, angre |
| `x` | tøm månedens beløp |

Navigeringen følger det du ser på skjermen. På PC er Oversikt, Måned og Poster
delt i to kolonner, og `j`/`k` holder seg da i kolonnen du står i, mens `h`/`l`
hopper til raden som ligger nærmest i kolonnen ved siden av. Piltastene fungerer
også som `h` `j` `k` `l`. Et merke nederst i hjørnet viser om du er i `NORMAL`
eller `INSERT`.

## Teknisk

- En statisk PWA i vanilla JS uten byggesteg og uten backend.
- **Bankkort** (*Oppsett → Kontoer → Bankkort*): alle kortene dere betaler med.
  Hvert kort trekker alltid fra én konto, og med de fire siste sifrene kjenner
  appen igjen kortet på kvitteringer («··7580»).
- **Føres som:** hver utgift er enten en **regning** (ett beløp i måneden, fast
  eller varierende, gjerne med forfallsdato) eller **forbruk** (et budsjett per
  måned for mat, husholdning og lignende, som fylles av kjøp og kvitteringer).
  Bare forbruksposter står i kjøpsarket. En kvittering for en regning, for
  eksempel et abonnement, fører månedens beløp på regningen i stedet for å lage
  et kjøp. Bankimporten gjør det samme: transaksjoner på forbruksposter blir
  kjøp, på regninger blir de månedens beløp. Postene du hadde fra før, fikk
  valget ut fra hvordan de var satt opp. Rett det på posten hvis noe er feil.
- **Tydelige navn på kontoer og kort:** navnet endres ved å trykke på det i
  *Oppsett → Kontoer*. To kontoer eller kort som heter nesten det samme (samme
  ord når ord som «konto», «kort», «regninger» og «Visa» er tatt bort), og der
  minst ett av navnene ikke sier hva det er, vises med hva de er i valglistene
  og på postene: «Revolut (kort ··1234)», «Revolut regninger (regningskonto)».
  Øverst under Kontoer står hvilke det gjelder, med en oppfordring om å gi dem
  tydeligere navn. Heter kortet «Revolut-kort», er det tydelig nok, og alt vises
  som før.
- **Betales fra:** på en utgift velger du ett sted pengene går fra: et av
  kortene, eller en konto. Et kort trekker alltid fra sin konto, så posten
  følger kortet (kortets konto endres under *Oppsett → Kontoer → Bankkort*), og
  et nytt kort kan legges til rett fra posten. Betales posten fra en konto, kan
  du i tillegg merke at den går på **autotrekk** eller **eFaktura**. Det er bare
  informasjon og vises på posten i lista. På inntekter heter feltet «Kommer inn
  på».
- **Kategorier kan legges sammen** i *Poster* og *Måned*: trykk på
  kategorinavnet, så vises bare antall poster og summen (i *Måned* ført mot
  budsjett, «2 poster · 6 273 kr / 6 000 kr»). «Skjul alle» og «Vis alle»
  øverst gjelder alle kategoriene. Fanene huskes hver for seg på enheten
  (`month:`-nøkler i `draupnir-collapsed`).
- **Lys eller mørk:** følger systemet, men kan overstyres per enhet under
  *Oppsett → Utseende*.
- **Oppsett:** personer, kontoer og bankkort, angrehistorikk, utseende,
  tastatur, sikkerhetskopi, kvitteringer, bankimport og Dropbox ligger i en egen
  fane. *Poster* viser bare postene. Kortene er lukket til du trykker på
  overskriften, «Vis alle» åpner alle, og enheten husker hvilke du har åpne.
- Dataene ligger i en **SQLite-database i nettleseren**
  ([sql.js](https://sql.js.org)). Den er lagret lokalt i IndexedDB og synkes som
  én fil til `Apps/draupnir/draupnir.sqlite` i Dropbox. Filen kan åpnes direkte
  med `sqlite3`.
- **Synken fletter rad for rad**: nyeste endring vinner, og slettinger synkes
  også. Dermed kan to personer og flere enheter føre inn samtidig uten å
  overskrive hverandre.

| Fil | Innhold |
|---|---|
| `js/db.js` | skjema, lokal lagring og fletting |
| `js/sync.js` | synk og felles grensesnitt for lagring (Dropbox er én av dem) |
| `js/household.js` | husstand: kryptert synk mot egen server |
| `server/worker.js` | synkserveren for husstand (Cloudflare Worker + R2) |
| `js/app.js` | visninger |
| `js/vim.js` | tastatur |
| `js/export.js` | CSV og databasefil |
| `js/owe.js` | hvem skylder hvem: hvem som betalte felles utgifter, og oppgjør |
| `js/notify.js` | varsler om regninger (Periodic Background Sync, uten server) |
| `js/bank.js` | bankkobling: innlogging i SpareBank 1, kobling av kontoer og henting av saldo |
| `js/fx.js` | valuta: kurser fra Norges Bank og omregning til kroner |
| `js/trends.js` | trend per kategori på Oversikt |
| `js/search.js` | søk i kjøp, varer fra kvitteringer og poster |
| `js/manual.js` | brukermanualen under *Oppsett → Hjelp* |
| `js/applock.js` | applås: PIN-kode og fingeravtrykk (WebAuthn) |
| `js/backup.js` | sikkerhetskopier og gjenoppretting |
| `js/bankimport.js` | import av kontoutskrift (CSV) |
| `js/purchases.js` | kjøp: arket for å føre dem, listen i *Måned* og forbrukskortet |
| `js/receipt.js` | leser kvitteringer med Claude Haiku 5.5 |
| `js/receiptqueue.js` | bilder som venter på enheten: delte kvitteringer og opplastinger til Dropbox (IndexedDB, også brukt av `sw.js`) |
| `js/spar.js` | Spar-fanen: spareforslag, mikrosparing, poeng, rekker, merker, premier, månedsavslutning, Finn penger og bryterne for funksjonene |
| `vendor/qrcode.js` | [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 (MIT), QR-koden i invitasjonen |
| `vendor/anthropic-sdk.mjs` | `@anthropic-ai/sdk` 1.8.0 samlet til én ES-modul med esbuild |
| `sw.js` | offline |

### Kjøre lokalt

```sh
python3 -m http.server 8765
# åpne http://localhost:8765
```

### Tester

Logikken uten nettleser testes med Node:

```sh
for f in tests/*.test.mjs; do node "$f"; done
```

Nettlesertestene i `tests/browser/` kjører appen i Chromium med Puppeteer, med
en ny profil per test. `run.mjs` starter en lokal server på en ledig port og
kjører alle, eller bare de som er nevnt:

```sh
cd tests/browser
npm install
node run.mjs             # alle
node run.mjs note refund # bare disse
```

Nettleseren er `/usr/bin/chromium`, eller den `CHROME_PATH` peker på. Feiler en
test, står profilen igjen i en midlertidig mappe, så du kan se på den. Testdata
er oppdiktet (Kari og Ola), aldri ekte tall.

### Husstand (kryptert synk uten Dropbox)

Under *Oppsett → Data og synk* kan du lage en **husstand**. Den lar flere dele
økonomien uten at noen trenger Dropbox eller en konto.

- **Kryptering:** databasen, kvitteringsbildene og sikkerhetskopiene krypteres
  på enheten med AES-GCM før de sendes. Det gjelder også filnavnene. Nøkkelen
  kommer fra en hemmelighet på 32 tilfeldige byte, som bare enhetene i
  husstanden har. Serveren lagrer bare uleselige data og en hash av
  tilgangsnøkkelen.
- **Lagring:** hemmeligheten ligger i `localStorage` på hver enhet, ikke i
  databasen.
- **Invitere:** «Inviter» viser en QR-kode og en lenke
  (`…/draupnir/#hus=<id>.<hemmelighet>`) som kan deles eller kopieres. Delen
  etter `#` sendes aldri til noen server. Når lenken åpnes, fjernes den fra
  adresselinjen, og appen spør «Bli med i husstanden?».
  - Er appen tom, hentes husstanden rett inn.
  - Har enheten egne poster, velger du **Slå sammen** eller **Erstatt det som er
    her**. Det tas en kopi først.
  - Til slutt spør appen «Hvem er du?». Du velger en person eller legger til deg
    selv, så filteret «Hvem» og private poster virker.
  - På iPhone har appen på hjemskjermen egen lagring, atskilt fra Safari. Der
    limer du inn lenken med «Bli med med lenke», eller «Jeg har fått en
    invitasjon» på velkomstkortet.
- **Fra Dropbox:** lager du husstanden mens Dropbox er tilkoblet, flytter synken
  over, og kvitteringsbildene flyttes med (hentes fra Dropbox og lagres kryptert
  i husstanden). Filene i Dropbox blir liggende. Når alle bildene er flyttet,
  kobles Dropbox fra. Feiler noen, forblir Dropbox tilkoblet så de fortsatt
  vises, og «Flytt kvitteringsbilder fra Dropbox» prøver igjen.
- **Bilder og kopier:** kvitteringsbilder og sikkerhetskopier lagres i
  husstanden når enheten er med i en.
- **Administrer husstanden:**
  - **Lag ny nøkkel** flytter alt (data, kvitteringsbilder og kopier) til en ny
    husstand med ny id og hemmelighet, og sletter den gamle. Alle andre enheter
    mister tilgangen og må inviteres på nytt. Bruk den når noen ikke skal være
    med lenger, eller lenken har kommet på avveie. Feiler flyttingen, er
    husstanden som før.
  - **Forlat husstanden** kobler bare denne enheten fra. Dataene blir liggende
    på enheten.
- **Slettet husstand:** finnes ikke husstanden lenger på serveren (for eksempel
  etter en ny nøkkel), oppretter ikke enheten den på nytt med sine egne data.

**Serveren** ligger i `server/`. Den er en Cloudflare Worker med R2-lagring og
har disse grensene: databasen maks 20 MB, hver fil maks 10 MB, og maks 500 MB
per husstand. CORS tillater bare appens egne adresser (`ORIGINS` i
`wrangler.toml`).

Slik setter du den opp:

```sh
cd server
npm install
npx wrangler login
npx wrangler r2 bucket create draupnir
npx wrangler deploy
```

Lim deretter Worker-adressen inn i `SYNC_URL` i `js/household.js`.

**Bankkobling** (`/bank/*` i samme Worker, bare for husstandene i
`BANK_HOUSEHOLDS`) lagrer ingenting: SpareBank 1-hemmeligheter og banktokens
ligger på enheten og sendes bare videre. For Revolut via Enable Banking trengs
appens private nøkkel og id som secrets:

Hvem som helst kan lage en husstand, så bankdelen er bare åpen for husstandene i
`BANK_HOUSEHOLDS` (andre får 403). Står den tom, er den åpen, og id-en logges
(`npx wrangler tail`).

```sh
npx wrangler secret put EB_PRIVATE_KEY   # PKCS#8 PEM (openssl genpkey -algorithm RSA)
npx wrangler secret put EB_APP_ID
npx wrangler secret put BANK_HOUSEHOLDS  # husstands-id-ene som får bruke bankene, kommaseparert
``` Står den tom, vises ikke husstand i appen.

Appen på `localhost:8765` og `:8766` kan synke med den publiserte serveren
(`ORIGINS`), men bankinnlogginger sendes bare tilbake til den publiserte appen
(`RETURN_ORIGINS`). For å kjøre serveren lokalt: `npm run dev` i `server/` (den
godtar også localhost som tilbakeadresse), og sett
`localStorage["draupnir-sync-url"] = "http://localhost:8787"` i appen.

Før en offentlig lansering bør oppretting av husstander beskyttes mot spam, for
eksempel med Cloudflare Turnstile.

### Sette opp Dropbox

1. Gå til <https://www.dropbox.com/developers/apps> og velg **Create app →
   Scoped access → App folder**, med navnet `draupnir`.
2. Under *Permissions* krysser du av for `files.metadata.read`,
   `files.content.read` og `files.content.write`. Den første trengs for å liste
   opp sikkerhetskopiene.
3. Lim inn **App key** i `DROPBOX_APP_KEY` i `js/sync.js`.
4. I appen går du til *Oppsett → Koble til Dropbox* på hver enhet. Alle enhetene
   bruker den samme Dropbox-kontoen.
