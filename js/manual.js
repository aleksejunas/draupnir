// User manual: Oppsett → Hjelp → Brukermanual. One collapsible section per
// topic, with a search field that filters sections and opens the matches.
// The text is Norwegian (it is shown to the user); keep it in step with README.

const MANUAL = [
  {
    title: "Kom i gang",
    body: `
      <p>Draupnir er et budsjett for husholdningen. Du legger inn <b>poster</b> (inntekter og utgifter), fører det som faktisk skjer, og appen viser hva som blir igjen.</p>
      <ol>
        <li><b>Kom i gang</b> på velkomstkortet spør om inntekt, faste utgifter og saldo i fire korte steg. Ingenting lagres før siste steg, og ett «Angre» fjerner alt.</li>
        <li><b>Få tallene på plass</b> øverst på Oversikt viser hva som mangler: startmåned, en inntekt med dag, saldo og usikre beløp. Står en post på 0 kr og appen har sett hva den koster (på en faktura, i banken eller på kjøp de siste seks månedene), er beløpet fylt ut for deg, med hvor det kommer fra. Sjekk det og trykk «Stemmer».</li>
        <li><b>Vis meg rundt</b> (her under Hjelp) er en kort omvisning som ikke endrer noe.</li>
        <li><b>Personvern</b> (her under Hjelp) forteller hva appen lagrer hvor, og hvem som kan se det.</li>
        <li><b>Hva er nytt:</b> etter en oppdatering viser appen én gang hva som er endret. Vil du se det igjen, trykker du <i>Hva er nytt</i> under Hjelp.</li>
      </ol>
      <p><b>Installer appen</b> på hjemskjermen (Chrome: ⋮ → <i>Installer app</i>, iPhone: Del → <i>Legg til på Hjem-skjerm</i>). Da virker den uten nett, kan ta imot delte kvitteringer og sende varsler.</p>
      <p>Fanene er <b>Oversikt</b>, <b>Måned</b>, <b>Poster</b>, <b>Spar</b> og <b>Oppsett</b>. Kortene i Oppsett er lukket til du trykker på overskriften.</p>`,
  },
  {
    title: "Poster: inntekter og utgifter",
    body: `
      <p>Trykk <b>Ny post</b> under <i>Poster</i>. En post har navn, kategori (for eksempel Abonnement › Strømmetjenester), beløp og hvor ofte den kommer.</p>
      <ul>
        <li><b>Fast eller varierende:</b> faste poster fyller seg selv ut hver måned. Varierende (strøm, mobil) står som <b>Mangler beløp</b> til du fører beløpet.</li>
        <li><b>Hvor ofte:</b> hver måned, kvartal, år, hver uke, annenhver uke eller én gang. Kvartal og år regnes om til et beløp per måned.</li>
        <li><b>Dag:</b> dagen den trekkes eller utbetales. Den brukes i Betalingsplanen, Snart, varsler og «Igjen til neste utbetaling».</li>
        <li><b>Føres som:</b> en <b>regning</b> har ett beløp i måneden. <b>Forbruk</b> (mat, husholdning) er et budsjett som fylles av kjøp.</li>
        <li><b>Betales fra:</b> et bankkort eller en konto, og eventuelt autotrekk eller eFaktura.</li>
        <li><b>Valuta:</b> en post kan ha pris i dollar, euro og andre valutaer. Se «Valuta».</li>
        <li><b>Notat:</b> skriv det du vil huske om posten, for eksempel «Olas telefon, her belastes også parkering». Notatet står i kursiv under posten i Poster, og <i>Søk</i> finner posten på ord i notatet. På en privat post er notatet like privat som navnet, og det krypteres når postene er låst med passord.</li>
        <li><b>Beløpet er ikke bekreftet:</b> posten vises med «≈» til du har ekte tall.</li>
        <li><b>Prisendring:</b> «fra januar: 149 kr». Budsjettet bruker gammel pris fram til da.</li>
        <li><b>Si opp</b> (⋯-menyen): velg siste trekk. Posten havner under «Tidligere» og kan gjenopptas.</li>
      </ul>
      <p>Under <i>Poster</i> kan du bytte til <b>Alle utgifter</b>, én liste med de største øverst.</p>`,
  },
  {
    title: "Valuta: regninger i dollar og euro",
    body: `
      <p>Et abonnement som trekkes i dollar eller euro (for eksempel Claude eller en app), kan være en <b>fast</b> post i valutaen.</p>
      <ul>
        <li>Velg <b>Valuta</b> ved siden av beløpet på posten ($ USD, € EUR, £ GBP, SEK eller DKK) og skriv prisen slik den står, for eksempel 20 eller 21,99.</li>
        <li>Appen regner om til kroner med <b>dagens kurs fra Norges Bank</b> (hentes én gang i døgnet) pluss bankens <b>valutapåslag</b>. Beløpet vises med «≈».</li>
        <li>Påslaget (1,5 % til du endrer det) og dagens kurser står under <i>Oppsett → Valuta</i>.</li>
        <li><b>Bankimporten</b> fører det faktiske kronebeløpet fra utskriften. At kursen svinger, gir ikke prisendring eller «uvanlig trekk». Går prisen opp i valutaen (for eksempel fra $20 til $25), foreslås en prisendring i dollar.</li>
        <li><b>Prisendringer</b> på posten skrives i valutaen.</li>
        <li><b>Kvitteringer</b> i valuta regnes om med kursen på kjøpsdagen. Varene beholder valutabeløpet i teksten, for eksempel «Claude Pro ($20)».</li>
        <li>Valgfeltet kan skjules under <i>Oppsett → Funksjoner</i>. Poster som allerede har valuta, regnes fortsatt om.</li>
      </ul>`,
  },
  {
    title: "Måned: føre faktiske beløp",
    body: `
      <p><i>Måned</i> viser hver post for den valgte måneden. Skriv inn det som faktisk ble trukket eller kom inn. Faste poster er fylt ut, men kan overstyres.</p>
      <ul>
        <li>Bytt måned med pilene ‹ ›.</li>
        <li>Trykk på et kategorinavn for å legge kategorien sammen. Da står bare antall poster og summen, for eksempel «2 poster · 6 273 kr / 6 000 kr». «Skjul alle» og «Vis alle» øverst gjelder alle kategoriene. Det du legger sammen her, gjelder ikke Poster, og valget huskes på enheten.</li>
        <li>Måneden du er i viser hva den <b>ventes å ende på</b>: ført beløp der det finnes, ellers budsjettet.</li>
        <li>Forbruksposter viser «brukt 3 200 av 8 000 kr» og listen over kjøpene.</li>
        <li>En regning som er langt over det vanlige, merkes «Uvanlig høyt».</li>
      </ul>`,
  },
  {
    title: "Søk",
    body: `
      <p>Trykk <b>⌕ Søk</b> i menyen (eller <kbd>Ctrl-K</kbd>, og <kbd>/</kbd> med vim-taster) for å søke i alt du har ført.</p>
      <ul>
        <li>Søket finner <b>kjøp</b> (butikk, post og kategori), <b>varer</b> fra kvitteringene og <b>poster</b>.</li>
        <li>Skriv flere ord for å snevre inn, for eksempel «rema snacks». Alle ordene må finnes.</li>
        <li>Et <b>tall</b> finner beløp, for eksempel «149».</li>
        <li>Toppen viser hvor mange kjøp og hva de kostet til sammen. Treff på varer telles med varens pris, ikke hele handelen.</li>
        <li>Treffene står med de nyeste først, delt per år. Trykk på et treff for å åpne kjøpet eller posten.</li>
        <li>Andres private poster er ikke med.</li>
      </ul>`,
  },
  {
    title: "Kjøp og kvitteringer",
    body: `
      <p>Trykk den runde <b>+</b>-knappen nederst til høyre, skriv beløpet og trykk Enter. Matposten er valgt på forhånd. Butikk og dato er valgfritt, og én handel kan deles på flere poster.</p>
      <ul>
        <li><b>Betalt med:</b> velg kortet eller kontoen. Brukskontoene står øverst, og regnings- og sparekontoer i en egen gruppe under (for eksempel drivstoff betalt fra bilkontoen). Appen husker hva du brukte sist.</li>
        <li><b>Kvittering:</b> trykk kameraknappen og ta bilde, eller bildeknappen for et skjermbilde eller en PDF. Claude leser butikk, dato og varer og fordeler dem på postene. Du ser over og trykker «Lagre». På en faktura eller et abonnement brukes datoen pengene trekkes (forfallsdato eller trekkdato), ikke fakturadatoen. Ser Claude at det er en faktura (eFaktura, AvtaleGiro, giro), får du knappen <b>Legg inn som faktura</b>: da havner den på regningen sin i stedet for som et kjøp.</li>
        <li><b>Del til appen</b> (Android): <i>Del → Draupnir</i> fra et skjermbilde eller en PDF, eller hold inne app-ikonet og velg <b>Ny kvittering</b>. Delte bilder venter til du godkjenner dem.</li>
        <li>Lesingen krever en API-nøkkel fra Anthropic (<i>Oppsett → Lese kvitteringer</i>). En kvittering koster rundt 1 øre.</li>
        <li>Kvitteringer fra 1 000 kr lagres som bilde, og kjøpet får «Vis kvittering» (nyttig for garanti).</li>
        <li>Fører du kvitteringen etter en bankimport, erstatter den kjøpet fra banken, så det ikke telles to ganger.</li>
        <li><b>Ingen post passer:</b> appen foreslår en ny post for varene, og under hver knapp står varene den gjelder. Forslagene er brede områder («Husholdning», «Hjem og interiør», «Gaver og jul»), ikke en post per vare. Mat og drikke, også godteri, brus, øl og cider, går alltid på matposten og skilles med merkene.</li>
      </ul>`,
  },
  {
    title: "Penger til noen som handler for deg",
    body: `
      <p>Gir du noen penger til å handle for deg, for eksempel 350 kr til sønnen som handler mat for 170 kr, er det bare de 170 kronene som er brukt. Resten er <b>penger ute</b> til den er tilbake. Oversikt viser et kort, «Penger ute hos Sønnen», med det som er gitt, brukt og igjen. Navnet på kortet kommer fra teksten på bankoverføringen. Trykk på navnet i overskriften for å endre det. Sender du mer til samme person mens kortet er åpent (innen to uker), foreslår «Til godkjenning» «Mer til …» på det samme kortet.</p>
      <ul>
        <li><b>Pengene ut:</b> når banken henter overføringen, velger du «Penger til noen som handler for meg» i «Til godkjenning» og skriver hvem. Du kan også velge det under <b>Betalt med</b> når du fører kjøpet og skrive hvor mye de fikk. Overføringen kjennes da igjen når den kommer fra banken.</li>
        <li><b>Kjøpet:</b> «Legg til kjøp» på kortet, eller velg pengene under <b>Betalt med</b>. Uten kvittering skriver du beløpet. Med kvittering trykker du «Kvittering» på kortet. Kommer kvitteringen etter at du skrev inn beløpet, erstatter den det du skrev, så det ikke telles to ganger.</li>
        <li><b>Resten:</b> kommer den tilbake på konto, kjennes den igjen fra banken av seg selv. Ellers trykker du «Fått kontant», eller «Får beholde» og velger en post, for eksempel Lommepenger.</li>
        <li><b>Brukt mer enn de fikk:</b> da står det «du skylder». Betaler du på konto, velger du pengene for overføringen i «Til godkjenning», ellers trykker du «Betalt kontant».</li>
        <li>Verken pengene ut eller det som kommer tilbake, teller på noen post. Kortet forsvinner når resten er 0.</li>
        <li>Gis pengene fra din egen konto som er satt til «Private kjøp», ser ikke de andre i husstanden kortet.</li>
      </ul>`,
  },
  {
    title: "Regning fra faktura",
    body: `
      <p>Trykk <b>Faktura</b> øverst under <i>Poster</i> og velg et skjermbilde eller en PDF av en faktura eller en purring. Claude leser avsender, totalbeløp, forfall, kontonummer og KID, og hver faktura dokumentet gjelder (fakturanummer, periode, forfall og beløp). En faktura delt på flere poster merkes betalt fra hvilken som helst av postene: «Merk hele fakturaen betalt» tar alle delene. Når banken henter betalingen, skjer det av seg selv. Du kan gjerne merke betalt før et autotrekk er gått: når trekket kommer fra banken, kobles det til fakturaen og tar plassen til merket ditt. Har posten en faktura med forfall denne måneden, er det fakturaens forfallsdato som gjelder i «Snart» og «Igjen til neste utbetaling», så alle delene av en faktura trekkes samme dag. Har fakturaen ingen forfallsdato (som en AvtaleGiro-oversikt), gjelder trekkdagen én av postene har, for alle delene. Leser du inn et dokument som allerede er lagret, står det hvilken post det ligger på. Skal det på en annen post, sletter du fakturaen der (× under Fakturaer) og leser det inn igjen. Fakturaer på en slettet post teller ikke.</p>
      <ul>
        <li><b>Måneden</b> en faktura føres i, er måneden perioden gjelder. Gjelder den flere måneder (en mobilregning med forrige måneds parkering og denne måneds abonnement), er det forfallsmåneden, så hver regning får sin egen måned.</li>
        <li><b>En purring</b> for flere fakturaer blir én rad per faktura, hver i sin måned. Du kan endre måned og beløp. Stemmer ikke summen med totalen, får du en advarsel.</li>
        <li><b>Før på</b> en regning du har: beløpet for posten i en måned blir summen av fakturaene for den måneden. Det <i>erstatter</i> det som var ført der fra før, og dialogen viser hva det blir («allerede ført 150 kr → erstattes med 211 kr»). Budsjettet endres ikke, og «Angre» tar det bort.</li>
        <li><b>Finnes fra før:</b> en faktura som alt er lest inn (samme kreditor og fakturanummer, giroens KID, eller samme periode og beløp), føres ikke en gang til. En purring for fakturaer du har, fyller bare inn det som manglet. Leser du det samme dokumentet to ganger, avvises det, men bare så lenge fakturaene fra det finnes: har du slettet en faktura (for eksempel fordi den havnet på feil post), kan du lese den inn igjen.</li>
        <li><b>Riktig post:</b> får posten Claude foreslår fakturaer fra en annen avsender (ett mobilselskap, mens denne er fra et annet), er «Ny regning …» valgt i stedet, og velger du posten likevel, sier appen fra. To abonnementer av samme slag blir da to poster.</li>
        <li><b>Ny regning …</b> lager posten med navn, kategori, beløp, trekkdag og eFaktura, fører fakturaene på den og åpner den, så du kan se over. Navnet står i et felt du kan rette før du lagrer, med et kort forslag («Bilforsikring» i stedet for «Bilforsikring AB12345 inkl. trafikkforsikringsavgift»), og under <i>Nye poster betales fra</i> velger du kontoen, for eksempel forsikringskontoen. Appen foreslår kontoen til en annen post i samme kategori.</li>
        <li><b>Én faktura på flere poster:</b> kommer for eksempel alle forsikringene på én faktura, men du har én post per forsikring, deler appen fakturaen av seg selv. Under <i>Fordeling på postene</i> står hver del (bil, hus, innbo …) med beløpet og posten Claude valgte, og du kan endre den eller velge «Ny regning». Hver post får sin del som månedsbeløp. Det samme gjelder en <b>mobilregning med kjøp fra tredjepart</b> (Strex, «Kjøp av varer og innholdstjenester», EasyPark og annen parkering betalt med mobilen): abonnementet blir én del og parkeringen en annen, så du kan føre parkeringen på sin egen regning (for eksempel «Parkering: EasyPark», Varierer). Under <i>Fakturaer</i> på posten ser du hvilken faktura den er en del av, og hva annet som er med på den. Én bankbetaling på hele summen betaler alle delene, og «Merk betalt», «Ikke betalt» og sletting gjelder hele fakturaen.</li>
        <li><b>Kredittkort:</b> står det et minstebeløp på fakturaen, viser vinduet det og spør <i>Hva betaler du?</i>: hele beløpet eller minstebeløpet. Det du velger, blir beløpet på fakturaen, og på den nye regningen hvis du lager en. Du kan også skrive et annet beløp i feltet.</li>
        <li><b>Autotrekk:</b> står det på fakturaen at beløpet trekkes automatisk (AvtaleGiro), merkes den og postene med autotrekk. I betalingslisten står den under <i>Trekkes automatisk</i>, ikke under det du skal betale. Er den forfalt uten at trekket er kommet, sier Snart fra.</li>
        <li><b>Betalingsliste:</b> har det hopet seg opp, velger du alle fakturaene og purringene på en gang. Appen finner ut hva som faktisk skal betales: én betaling per faktura, med den nyeste purringen som har den (ellers giroen), KID, kontonummer og beløp, det som haster øverst. Under <i>Trenger ikke betales</i> står giroer en purring dekker, eldre purringer og fakturaer som trolig er betalt (de mangler i den nyeste purringen, selv om de forfalt før den). Er en faktura i en purring alt betalt, står det hvor mye du skal betale i stedet for hele beløpet. <b>Før på budsjettet</b> fører alle fakturaene på regningen du velger per kreditor, hver i sin måned.</li>
        <li><b>Forfalt</b> vises i rødt når forfallsdatoen er passert. En purring uten egen forfallsdato viser <b>Snarest</b>.</li>
        <li>Kontonummer og KID står i blokker for å være lette å lese, men «Kopier» kopierer bare sifrene. Felt Claude var usikker på, er merket med ⚠.</li>
        <li>Et lite bilde av fakturaen vises øverst. Trykk på det for å se hele.</li>
        <li>Det som lagres per faktura: post, kreditor (kontonummeret det betales til), fakturanummer, periode, forfall, beløp og KID-ene den er fakturert med (giroens og hver purrings). Selve bildet lagres ikke.</li>
        <li><b>Betalt eller ikke:</b> en betaling fra banken kobles til fakturaene av seg selv bare når den går nøyaktig opp: KID-en i betalingen er fakturaens, eller den gikk til kreditorens kontonummer, og beløpet er det som gjenstår på de eldste ubetalte. 422 kr med purringens KID betaler september og oktober. Et avvik på 1–2 kroner godtas, fordi banken runder øre (1 499,60 kr blir 1 500) og delene av en faktura rundes hver for seg. Alt annet venter under <b>Betalinger uten faktura</b> (i Snart og under <i>Fakturaer</i> på posten), der du velger hvilke fakturaer den betaler.</li>
        <li>Under <i>Fakturaer</i> på posten står hver faktura som Ubetalt, Delvis betalt, Forfalt eller Betalt, med betalingene som dekker den. Fargen på stripen til venstre og merket viser det samme: grønn er betalt, oransje er ubetalt eller delvis betalt, rød er forfalt. Knappen <b>Merk betalt</b> er grønn på det som gjenstår, og <b>Ikke betalt</b> er dempet (stiplet) på det som er betalt. Trykk på en betaling for å endre fordelingen. «Ikke betalt» tar betalingen av fakturaen, og den kobles ikke på nytt av seg selv. «Merk betalt» er for det du har betalt utenom banken appen ser. Forfalte fakturaer som ikke er betalt, vises i Snart.</li>
        <li><b>Månedsbeløpet</b> for en regning regnes ut: et beløp du har skrevet inn selv vinner, ellers summen av månedens fakturaer, ellers bankbetalingene i måneden som ikke betaler en faktura. En betaling i november for fakturaene i september og oktober endrer derfor ikke november. Måned viser hvor beløpet kommer fra («fra fakturaer», «fra banken»), og «Overstyrt · bruk beregnet» fjerner et beløp du har skrevet inn.</li>
        <li>Bruker den samme API-nøkkelen som kvitteringene. Fakturaer i valuta regnes om til kroner.</li>
      </ul>`,
  },
  {
    title: "Oversikt og Snart",
    body: `
      <ul>
        <li><b>Snart</b> viser regninger de neste dagene, inntekt som må føres, kvitteringer som venter og gammel saldo.</li>
        <li><b>Igjen til neste utbetaling:</b> skriv inn saldoen på brukskontoen. Appen trekker fra regningene før neste lønning og viser hva du har til mat og forbruk, og omtrent per dag. Etter noen dager blir tallet et anslag («≈»).</li>
        <li><b>Forbruk denne måneden</b> viser hva som er igjen av forbruksbudsjettet. Bryteren <b>Uke</b> viser det for uka.</li>
        <li><b>Sjekkliste på lønningsdagen:</b> overføringene til regningskonto og sparemål, med kontonummer du trykker for å kopiere. Kommer inntekten flere ganger i måneden (som AAP annenhver uke), står bare denne utbetalingens del: halvparten når det er to utbetalinger, en tredjedel når det er tre. Over listen står det hvor stor del det er av månedens sum. Vil du ikke at appen skal kunne overføre, slår du av <b>Overfør fra sjekklisten</b> under <i>Oppsett → Funksjoner</i>; da er listen bare til å hake av. Er SpareBank 1 koblet til på enheten, har hver rad knappen <b>Overfør</b>: du ser beløp, fra- og tilkonto, og ingenting sendes før du trykker «Overfør» i vinduet. Svarer ikke banken, står det «Sjekk nettbanken» på raden. Appen prøver aldri på nytt av seg selv, så du sender ikke dobbelt.</li>
        <li><b>Betalingsplan</b>, <b>Året</b>, <b>Prisendringer</b> og <b>Per person</b> ligger lenger ned og åpnes ved å trykke på overskriften.</li>
      </ul>`,
  },
  {
    title: "Trend per kategori",
    body: `
      <p>Kortet <b>Trend per kategori</b> på <i>Oversikt</i> (trykk på overskriften for å åpne det) viser hva hver utgiftskategori har kostet de siste 12 månedene.</p>
      <ul>
        <li>Hver kategori har et lite stolpediagram, <b>snitt per måned</b> og en pil: <b>↑ 14 %</b> betyr at de siste tre månedene har kostet 14 % mer enn månedene før. Innenfor ±10 % står det «stabil».</li>
        <li>Trykk på en kategori for et stort diagram med snittlinje, beløpet for hver måned, postene i kategorien og en tabell.</li>
        <li>Måneden du er i vises svakere og telles ikke i snittet, siden den ikke er over.</li>
        <li>Tallene er det som er ført. Følger filteret <b>Hvem</b>, og måneder før startmåneden er ikke med.</li>
        <li>Kan slås av under <i>Oppsett → Funksjoner</i>.</li>
      </ul>`,
  },
  {
    title: "Kontoer og bankkort",
    body: `
      <p>Under <i>Oppsett → Kontoer</i> legger du inn kontoene. Hver konto har en type:</p>
      <ul>
        <li><b>Brukskonto:</b> der pengene til mat og forbruk står. Får «Igjen til neste utbetaling».</li>
        <li><b>Regningskonto:</b> regninger trekkes herfra. «Overføringer og avsetning» viser hva som skal dit hver måned, også til kvartals- og årsregninger.</li>
        <li><b>Sparekonto:</b> buffer, sparemål og mikrosparing.</li>
      </ul>
      <p>Kontonummeret sjekkes for skrivefeil og kan kopieres med ⧉. Kontoer kan <b>skjules</b>. Under <b>Bankkort</b> legger du inn kortene med de fire siste sifrene, så appen kjenner dem igjen på kvitteringer.</p>
      <p><b>✕</b> på en konto spør først: knappen blir rød og sier «Slett kontoen?», og et nytt trykk innen fire sekunder sletter. Etterpå får du en melding med «Angre» hvis det var feil. <b>Kredittkort</b> er en egen kontotype: kort fra banken blir det av seg selv, og en konto som heter noe med Mastercard eller Visa får forslag om å bli det. Kredittkort teller ikke med i «Igjen til neste utbetaling», siden saldoen er gjeld og ikke penger du har. Holder du musepekeren over en knapp som bare viser et symbol, står det hva den gjør.</p>
      <p><b>Navn</b> på kontoer og kort endrer du ved å trykke på navnet. Heter et kort og en konto nesten det samme (for eksempel kortet «Revolut» og kontoen «Revolut regninger»), står det i valglistene hva de er: «Revolut (kort ··1234)» og «Revolut regninger (regningskonto)». Øverst under Kontoer står hvilke det gjelder. Sier navnet selv hva det er («Revolut-kort»), trengs det ikke.</p>
      <p>Har kontoen en <b>eier</b>, brukes det i «Hvem skylder hvem».</p>`,
  },
  {
    title: "Bankkobling: saldo og transaksjoner av seg selv",
    body: `
      <p>Appen kan hente saldoen fra <b>SpareBank 1</b> selv når du åpner den, så «Igjen til neste utbetaling», «Dekker regningskontoen?» og sparekontoene alltid er ferske.</p>
      <ol>
        <li>Lag en gratis <b>Personlig klient</b> på developer.sparebank1.no med adressen som står i <i>Oppsett → Bankkobling</i> som redirect URI. Hver person lager sin egen.</li>
        <li>Lim inn innloggingslenken fra portalen (den fyller ut client id og bank), og client secret. Trykk <b>Logg inn med BankID</b>.</li>
        <li>Velg hvilke kontoer som skal hentes. Kontoer med samme kontonummer er valgt allerede, og andre kan bli nye kontoer i appen.</li>
      </ol>
      <ul>
        <li><b>Transaksjoner</b> hentes også. De appen kjenner igjen (du har valgt post for samme butikk før), føres av seg selv, og du får «Angre» på dem. Resten står i <i>Snart</i> som «… til godkjenning». Trykk, velg post, og neste gang føres de samme av seg selv.</li>
        <li>Hver transaksjon tas bare én gang, også om begge telefonene henter, og også om banken gir den ny id, dato eller tekst ved en senere henting. Finnes ingen passende post, velger du <b>Ny post …</b> nederst i listen: skriv navn, kategori og hvem den tilhører, og trykk <i>Opprett</i>. Kommer pengene fra noen i husstanden (for eksempel en overføring fra Kari til huslånet), foreslår appen «Fra Kari» med Kari som eier og kontoen pengene kom inn på. Neste gang føres samme avsender av seg selv. Pengene kan også <b>øremerkes</b> en regning (se under). Er det penger <b>tilbake på en regning</b> (for eksempel Norgespris eller strømstøtte fra nettselskapet, eller en refusjon), velger du regningen under <i>Tilbake på en regning</i> («Tilbake: Strøm»). Da trekkes beløpet fra det regningen koster den måneden, også når fakturaen er lest inn: en strømfaktura på 3 000 kr og 1 800 kr tilbake blir 1 200 kr. Fakturaen står fortsatt som betalt med hele beløpet, og neste gang føres samme avsender dit av seg selv. Ligger det likevel duplikater i <i>Til godkjenning</i>, trykker du <b>Fjern duplikater</b> øverst der: rader med samme beløp innen tre dager og lik tekst slås sammen til én. Det kan angres, og en ekte transaksjon som ble fjernet, kommer tilbake ved neste henting. Kortkjøp som bare er reservert, venter til de er bokført. Overføringer mellom egne kontoer, mikrosparing og kjøp du alt har tatt bilde av kvitteringen til, føres ikke. Penger du setter inn på din egen Revolut med kortet, er også en overføring når Revolut er koblet til. Sender banken bare kortlinjen («3270 10.12 NOK 181.40 REMA 1000 GRORUD 1.0000»), leser appen butikken ut av den.</li>
        <li>Første gang hentes transaksjonene fra starten av måneden, men ikke det en CSV-import allerede har dekket.</li>
        <li>Det er <b>disponibelt beløp</b> som hentes, altså saldo minus kortkjøp som er reservert men ikke bokført. For kredittkort hentes det du skylder.</li>
        <li>Saldoen hentes når appen åpnes (høyst hver tredje time), eller med <b>Hent nå</b>. Den raskeste veien er knappen <b>↻ hentet …</b> øverst i «Igjen til neste utbetaling» på Oversikt: den henter saldo og transaksjoner med en gang og viser når det sist ble hentet.</li>
        <li><b>Kontoer uten eget navn:</b> har du ikke gitt en konto et navn i nettbanken, sender banken navnet ditt («Ola Nordmann»). Da kaller appen den heller det banken sier den er, med de fire siste sifrene: «BSU ··4521», «Sparekonto ··7712» eller «Konto ··0099» når banken ikke sier mer. Typen følger med: BSU, sparekonto, aksjesparekonto og pensjonskonto blir sparekonto, og en ukjent konto uten penger på blir sparekonto, ikke brukskonto. Kontoer du allerede har, får det nye navnet neste gang appen henter, men bare hvis de fortsatt heter som eieren. Navn du har gitt selv, røres ikke. Revolut gir alle kontoene navnet ditt; de heter «Revolut NOK», «Revolut EUR» og så videre, med de siste sifrene når det er flere i samme valuta. Kontoene i <i>Bankkobling</i> står alfabetisk. Kobler du til på nytt, finner appen igjen kontoene fra sist, også kort og Revolut-kontoer uten norsk kontonummer, så de ikke lages to ganger.</li>
        <li>Bankene begrenser hvor ofte de kan spørres. Sier banken «for mange hentinger», venter appen til tiden banken oppgir (ellers et kvarter), også om du trykker <b>Hent nå</b>. Feltet viser når du kan prøve igjen. Revolut tillater bare noen få hentinger i døgnet når du ikke selv er innlogget.</li>
        <li>Innloggingen og nøklene ligger kryptert bare på denne enheten. Serveren sender bare kallene videre og lagrer ingenting.</li>
        <li>Kontoene du velger, hentes av alle enhetene dine som er logget inn i banken, for eksempel både telefonen og PC-en. Du trenger ikke velge dem på nytt på hver enhet, og en transaksjon føres bare én gang. En felleskonto som allerede hentes av en annen person, står merket. «Koble fra» på én enhet tar ikke kontoene fra de andre enhetene dine.</li>
        <li><b>Hva de andre ser</b> velger du per konto i <i>Oppsett → Kontoer</i>: <b>Alt</b>, <b>Private kjøp</b> (de andre ser bare summen per post og måned, som «Privat – Ola (3 kjøp)») eller <b>Bare saldo</b> (ingen transaksjoner hentes). Egne kontoer er private og felleskontoer «Alt» til du velger noe annet, og kjøp som alt er hentet, følger valget. Budsjettet og summene stemmer for alle uansett. Bare den som eier kontoen, kan endre valget, og transaksjoner til godkjenning fra en privat konto vises bare for eieren. Som private poster er dette diskresjon, ikke kryptering.</li>
        <li>Går innloggingen ut, står det «Logg inn på nytt».</li>
        <li><b>Revolut</b>: trykk <b>Koble til Revolut</b> og logg inn i Revolut-appen. Det går gjennom Enable Banking og varer i opptil 180 dager. En uke før det går ut, sier <i>Snart</i> fra. Kontoer i euro regnes om til kroner med dagens kurs.</li>
        <li><b>Koble fra</b> sletter innloggingen på enheten. Saldoene blir liggende.</li>
        <li>Krever en husstand (<i>Oppsett → Data og synk</i>), og kan slås av under <i>Funksjoner</i>.</li>
        <li><b>Til godkjenning:</b> «Foreslått» betyr at Claude har gjettet posten. Claude vet hvilken konto pengene gikk fra, og hva postene koster og betales fra. Under står to spørsmål: <i>Flytte postene til kontoen?</i> (posten betales fra en annen konto i appen) og <i>Endre budsjettet?</i> (beløpet er et annet enn budsjettet). De er bare krysset av når appen er ganske sikker; en enkelt betaling langt fra budsjettet er oftere en delbetaling enn en ny pris. Det du velger, huskes for kontoen pengene gikk fra: betaler du samme mottaker fra to kontoer for ulike ting, lærer hver konto sin egen post.</li>
      </ul>`,
  },
  {
    title: "Import fra banken",
    body: `
      <p>Last ned kontoutskriften som CSV fra nettbanken (laget for SpareBank 1) og velg den under <i>Oppsett → Importer fra banken</i>. Du kan velge filer for flere kontoer på én gang.</p>
      <ul>
        <li>Appen foreslår post for hver transaksjon. Du retter før noe lagres, og den lærer av valgene.</li>
        <li>Kjøp du har ført fra før, hoppes over. Overføringer mellom egne kontoer også.</li>
        <li>Faste inntekter og trekk uten post foreslås som nye poster, og nye priser som prisendringer.</li>
        <li>Regninger som skulle vært trukket, men mangler i filen, vises (glemt eFaktura?).</li>
        <li><b>✨ La Claude foreslå poster</b> for det appen ikke kjenner igjen. Bare dato, tekst og beløp sendes.</li>
        <li>Saldoen etter siste transaksjon kan fylles inn.</li>
        <li><i>Snart</i> minner deg på å importere når det er over ti dager siden sist, eller lønna er kommet. Hentes alle brukskontoene du ser fra banken, kommer ikke påminnelsen.</li>
      </ul>
      <p>Filen leses bare på enheten. Transaksjoner på regninger og inntekter lagres (dato, beløp, de første 80 tegnene av teksten, kontonummeret og en KID som hører til en faktura), så månedsbeløpet kan regnes ut og betalinger kobles til fakturaer. Kjøp blir kjøp, som før. Hele importen kan angres.</p>`,
  },
  {
    title: "Spar: sparemål, forslag og poeng",
    body: `
      <ul>
        <li><b>Sparemål:</b> mål, hvor mye som er spart og hvor mye du setter av. Med frist regner appen ut hva som trengs per måned. «Sett inn» fører et innskudd.</li>
        <li><b>Lån og gjeld:</b> legg inn restgjeld, rente, når lånet er nedbetalt, annuitet eller serie, og eventuelt termingebyr og hvor mye du lånte. Appen regner ut terminbeløpet, renter og gebyrer resten av tiden, og hvor mye som er betalt ned. Restgjelden går ned av seg selv måned for måned (≈ foran beløpet); skriv inn den riktige når du vil. Under <i>Hva om du betaler ekstra?</i> ser du hvor mye tidligere lånet blir nedbetalt, og hva du sparer, med et ekstra beløp hver måned eller et engangsbeløp. Lånet kan kobles til regningsposten det trekkes som (eller lage en ny), og er beløpet på posten et annet enn terminbeløpet, kan du rette det med ett trykk.</li>
        <li><b>Formue:</b> det som står på sparekontoene og det du eier (bolig, bil, aksjer og fond, med verdien du tror de har), minus gjelden fra lånene. Appen tar vare på formuen hver måned, så du får en kurve over tid, og ser hvor mye den har endret seg siden forrige måned og på et år. Eiendeler legger du til og endrer i kortet. Sparekontoer uten saldo er ikke med.</li>
        <li><b>Spareforslag:</b> med fersk saldo foreslår appen hva du trygt kan sette av nå, etter forbruk og en buffer.</li>
        <li><b>Mikrosparing:</b> legg inn bankens mikrosparing (for eksempel 5 kr per kortkjøp), så regnes den med.</li>
        <li><b>Poeng og rekke:</b> poeng for å føre kjøp, holde budsjettet og spare. Ukesrekka teller uker på rad du har ført noe.</li>
        <li><b>Premier:</b> egne belønninger du kjøper med poeng.</li>
        <li><b>Månedsavslutning:</b> de første dagene i måneden: hvordan forrige måned gikk, en sjekkliste, og hva du gjør med det som ble til overs. Det kan deles mellom kos og sparing, eller du kan krysse av poster under <i>Ta med til</i>: det de ikke brukte, blir ekstra budsjett på posten neste måned (for eksempel Mat +500 kr). Måned viser det som «inkl. 500 kr fra november».</li>
        <li><b>Kos og småkjøp:</b> godteri, snacks, brus, alkohol, snus og ferdigmat fra kvitteringene, med valgfri grense.</li>
        <li><b>Finn penger:</b> abonnementer, prisøkninger og poster som går over eller under budsjett.</li>
      </ul>`,
  },
  {
    title: "Personer og private poster",
    body: `
      <p>Under <i>Oppsett → Personer</i> legger du inn hvem som er i husholdningen og velger hvem enheten tilhører. Poster uten person regnes som felles.</p>
      <ul>
        <li>Filteret <b>Hvem</b> øverst viser én person om gangen.</li>
        <li>En post kan merkes 🔒 <b>privat</b>. På andres enheter vises den bare som én samlet linje («Privat – Kari: 129 kr»). Kjøp, kvitteringer og fakturaer på posten er skjult overalt for de andre: i søk, butikkforslag, Kos og småkjøp, bankimporten og betalingslisten. I «Hvem skylder hva» står de som én sum per måned.</li>
        <li><b>Lås private poster med passord</b> (Oppsett → Personer): navn og kategori på dine private poster, kjøpene, betalingene og fakturaene på dem, bankreglene og det banken har hentet fra dine private kontoer, krypteres før det forlater enhetene dine. Beløpene står åpne, så summene går opp for de andre. Trykk «Vis» ved feltet for å se det du skriver, og «Vis passordene» for å sammenligne de to. Bruker du 1Password eller en annen passordbehandler, trykker du i feltet <i>før</i> du trykker «Vis»: da tilbyr den å lage passordet og lagrer det som «Draupnir – navnet ditt». På en ny enhet skriver du passordet én gang («Lås opp» på Oversikt); til da hentes ikke kjøp fra dine private kontoer. <b>Glemmer du passordet, er det krypterte borte for godt</b>, så ta gjerne en kopi først. Du kan bytte passord, låse enheten igjen eller slå det av.</li>
        <li>Dette er diskresjon, ikke sikkerhet: alle data ligger i den delte databasen.</li>
      </ul>`,
  },
  {
    title: "Øremerkede penger",
    body: `
      <p>En inntekt kan betale én bestemt regning, for eksempel når Kari overfører til huslånet hver måned.</p>
      <ul>
        <li>Velg <b>Øremerket til</b> på inntektsposten (eller i <i>Ny post …</i> i <i>Til godkjenning</i>).</li>
        <li>Regningen trekkes fra det du må overføre til kontoen og sette av hver måned, opp til det inntekten gir. Under <i>Sett av</i> står det «dekkes av Fra Kari».</li>
        <li>Gir inntekten mer enn regningen, blir resten stående på kontoen. Den brukes ikke til de andre regningene der.</li>
        <li>Trykk <b>Lag sparemål</b> under regningen, så spares resten i et eget sparemål på samme konto. Hver måned inntekten har kommet inn, settes resten inn av seg selv. Sparemålet står ikke i overføringslisten på lønningsdagen, for det er ikke du som overfører pengene.</li>
      </ul>`,
  },
  {
    title: "Rekkefølge og sortering",
    body: `
      <p>Kontoer, sparemål, lån, kategorier og poster står alfabetisk, med Æ, Ø og Å til slutt. I valglistene for poster er postene samlet under kategorien sin.</p>
      <p>Der det står beløp, kan du velge rekkefølge med <b>Sorter</b> over listen. Valget huskes på enheten.</p>
      <ul>
        <li><b>Sparekontoer</b> (Spar): navn eller mest penger.</li>
        <li><b>Igjen til neste utbetaling</b> (Oversikt): navn eller mest igjen.</li>
        <li><b>Kontoer</b> (Oppsett): navn eller saldo.</li>
        <li><b>Sparemål</b>: navn, nærmest målet eller mest spart.</li>
        <li><b>Lån</b>: navn eller mest gjeld.</li>
        <li><b>Poster</b>: beløp eller navn.</li>
      </ul>
      <p>Det som ikke har saldo eller beløp, kommer sist.</p>`,
  },
  {
    title: "Hvem skylder hvem",
    body: `
      <p>Kortet på <i>Oversikt</i> (når dere er minst to) holder regnskap med hvem som har lagt ut for hva.</p>
      <ul>
        <li>En <b>felles</b> utgift betalt fra én persons konto eller kort deles etter <b>Felles deles</b> øverst på kortet: <i>Likt</i>, <i>Etter inntekt</i> (den som tjener mest, betaler mest, regnet fra inntektspostene til hver person denne måneden) eller <i>Egen fordeling</i> i prosent. Endrer du fordelingen, regnes alt fra startmåneden om.</li>
        <li>En <b>personlig</b> utgift betalt fra en annens konto skyldes i sin helhet.</li>
        <li>Betalt fra en <b>felleskonto</b>: ingen skylder noe.</li>
        <li><b>Gjør opp</b> registrerer en betaling, hel eller delvis, og kan angres.</li>
      </ul>
      <p>Kontoene og kortene må ha eier under <i>Oppsett → Kontoer</i>. Kjøp der appen ikke vet hvilken konto som ble brukt, telles ikke.</p>`,
  },
  {
    title: "Varsler om regninger",
    body: `
      <p><i>Oppsett → Varsler</i>: ett varsel dagen før og samme dag som regninger trekkes, for eksempel «I morgen: Strøm ≈ 1 200 kr». Regninger med eFaktura merkes «godkjenn».</p>
      <p><b>Lav saldo:</b> skriv inn en grense under Varsler, for eksempel 1 000 kr. Går «Igjen til neste utbetaling» under den, står «Under grensen din på 1 000 kr» i kortet på Oversikt, og med varsler på kommer det et varsel («Lite igjen på Brukskonto: 800 kr»). Varselet kommer én gang per nytt beløp, ikke hver dag. Grensen gjelder hele husstanden; tomt felt betyr ingen grense.</p>
      <ul>
        <li>Krever at appen er <b>installert på hjemskjermen i Chrome på Android</b>. I andre nettlesere, for eksempel Vivaldi, kommer varslene bare når du åpner appen.</li>
        <li>Chrome bestemmer når på døgnet varselet kommer, omtrent én gang i døgnet. Bruker du appen sjelden, kan det gå lenger.</li>
        <li>Ingenting sendes fra telefonen. Gjelder bare enheten du slår det på.</li>
        <li><b>Send testvarsel</b> viser hvordan det ser ut.</li>
      </ul>`,
  },
  {
    title: "Husstand: dele med andre",
    body: `
      <p>Under <i>Oppsett → Data og synk</i> lager du en <b>husstand</b>. Da kan flere dele budsjettet uten konto og uten Dropbox. Alt krypteres på enheten før det sendes, og serveren kan ikke lese det.</p>
      <ol>
        <li>Trykk <b>Lag husstand</b>.</li>
        <li>Trykk <b>Inviter</b> og vis QR-koden eller del lenken.</li>
        <li>Den andre åpner lenken, velger <b>Slå sammen</b> eller <b>Erstatt</b>, og svarer på «Hvem er du?».</li>
      </ol>
      <ul>
        <li>På iPhone: lim inn lenken med <b>Bli med med lenke</b> i appen på hjemskjermen.</li>
        <li><b>Lag ny nøkkel</b> fjerner tilgangen for alle andre. Bruk den hvis noen ikke skal være med lenger, eller lenken har kommet på avveie.</li>
        <li><b>Forlat husstanden</b> kobler bare denne enheten fra. Dataene blir liggende.</li>
      </ul>
      <p>Synken fletter rad for rad, så flere kan føre samtidig. Appen virker uten nett og synker når nettet er tilbake.</p>`,
  },
  {
    title: "Applås",
    body: `
      <p><i>Oppsett → Applås</i>: PIN-kode, og eventuelt fingeravtrykk, før appen viser noe.</p>
      <ul>
        <li><b>Hold appen åpen</b> 1–60 minutter etter at du går ut av den, eller lås med en gang.</li>
        <li>Etter fem feil PIN må du vente litt.</li>
        <li>Gjelder bare denne enheten. Glemmer du PIN-koden, må appens data slettes i nettleseren og hentes inn igjen fra synken.</li>
        <li>Tips: Androids <i>Utvid opplåsing</i> holder telefonen åpen mens øreproppene eller klokka er i nærheten.</li>
      </ul>`,
  },
  {
    title: "Sikkerhetskopi og gjenoppretting",
    body: `
      <ul>
        <li>Hver dag tas en kopi på enheten og i skyen (husstand eller Dropbox).</li>
        <li>Kopier fra de siste 14 dagene beholdes, og én per måned så lenge du velger.</li>
        <li><b>Nødkopi</b> tar en kopi med en gang og laster ned databasefilen.</li>
        <li><b>Gjenopprett:</b> velg en kopi. Appen tar først en kopi merket «før gjenoppretting», så du kan gå tilbake.</li>
        <li><b>Angrehistorikk</b> øverst i Oppsett viser de siste 50 endringene. Ctrl-Z eller «Angre» i meldingene angrer.</li>
        <li><b>Eksport</b> til regneark (CSV) og nedlasting av databasefilen ligger under Data og synk.</li>
      </ul>`,
  },
  {
    title: "Funksjoner, utseende og tastatur",
    body: `
      <ul>
        <li><b>Funksjoner:</b> slå av det du ikke bruker. Det som er lagret, blir liggende. Gjelder alle enhetene.</li>
        <li><b>Startmåned:</b> måneder før den telles ikke.</li>
        <li><b>Slå sammen poster:</b> velg «Slå sammen med …» i ⋯-menyen på en post, og velg posten alt skal flyttes til. Kjøpene, banktrekkene, fakturaene, bankreglene og beløp du har skrevet inn, flyttes dit, og den første posten slettes. Posten du beholder, beholder navn og budsjett. Kan angres.</li>
        <li><b>Rydd opp:</b> finner det som kan henge igjen fra tidligere. <i>Bankregler</i> viser hvilken tekst fra banken som føres på hvilken post: velg en annen post, eller slett regelen (×), så kommer neste trekk i «Til godkjenning». Regler som peker på en slettet eller oppsagt post, står først; søk for å finne en bestemt, for eksempel «onepark». <i>Beløp du har skrevet inn</i> er måneder der et tall du skrev, vinner over fakturaene eller banken («Bruk 800 kr» tar det bort). <i>Poster uten aktivitet</i> er månedlige poster appen ikke har sett på en faktura, i banken eller på et kjøp de siste tre månedene (vises når banken har hentet så lenge): «Si opp» eller «Behold». <i>Mulige duplikater</i> er poster med nesten samme navn, som «Lading» og «El-lading»: «Slå sammen …» lar deg velge hvilken du beholder. <i>Kjøp fra kortlinjen</i> vises når banken bare ga kortlinjen («3270 10.12 NOK 181.40 REMA 1000 GRORUD»): før v177 havnet alle slike kjøp på samme post. Velg riktig post, slett det som ikke er et kjøp (×), og trykk «Resten ser riktig ut». Alt kan angres.</li>
        <li><b>Utseende:</b> lys eller mørk, eller følg telefonen.</li>
        <li><b>Tastatur:</b> vim-taster på PC. Trykk <kbd>?</kbd> for alle hurtigtastene.</li>
      </ul>`,
  },
  {
    title: "Farger og tegn",
    body: `
      <dl class="manual-legend">
        <dt><span class="manual-dot" style="background:var(--teal)"></span></dt><dd>Inntekt</dd>
        <dt><span class="manual-dot" style="background:var(--blue)"></span></dt><dd>Fast utgift</dd>
        <dt><span class="manual-dot" style="background:var(--yellow)"></span></dt><dd>Varierende post</dd>
        <dt><span class="manual-dot" style="background:var(--orange)"></span></dt><dd>Mangler beløp</dd>
        <dt><span class="manual-dot" style="background:var(--violet)"></span></dt><dd>Inneværende måned</dd>
        <dt>≈</dt><dd>Anslag eller beløp som ikke er bekreftet</dd>
        <dt>🔒</dt><dd>Privat post</dd>
        <dt>✨</dt><dd>Foreslått av Claude</dd>
      </dl>`,
  },
];

function renderManual(query = "") {
  const q = query.trim().toLowerCase();
  const box = document.getElementById("manualBody");
  box.innerHTML = MANUAL.map((s, i) => {
    const text = `${s.title} ${s.body.replace(/<[^>]+>/g, " ")}`.toLowerCase();
    if (q && !text.includes(q)) return "";
    return `<details class="manual-section"${q ? " open" : ""} data-i="${i}"><summary>${s.title}</summary><div class="manual-text">${s.body}</div></details>`;
  }).join("") || `<p class="muted">Fant ingenting om «${query.replace(/[<>&"]/g, "")}».</p>`;
  if (q) markManual(box, q);
}

// Wrap each match of the search in <mark> (text nodes only)
function markManual(box, q) {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue.toLowerCase().includes(q)) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const lower = text.toLowerCase();
    const frag = document.createDocumentFragment();
    let at = 0;
    for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, at)) {
      frag.append(text.slice(at, i));
      const m = document.createElement("mark");
      m.textContent = text.slice(i, i + q.length);
      frag.append(m);
      at = i + q.length;
    }
    frag.append(text.slice(at));
    node.replaceWith(frag);
  }
}

function openManual() {
  const search = document.getElementById("manualSearch");
  search.value = "";
  renderManual();
  document.getElementById("manualDialog").showModal();
}

function initManual() {
  document.getElementById("manualBtn").addEventListener("click", openManual);
  document.getElementById("manualSearch").addEventListener("input", (e) => renderManual(e.target.value));
  document.getElementById("closeManualBtn").addEventListener("click", () => document.getElementById("manualDialog").close());
}
