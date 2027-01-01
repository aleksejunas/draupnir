// «Nytt i Draupnir»: after an update, what has changed, once per version on
// each device (localStorage), and again from Oppsett → Hjelp. Newest first;
// v is the version in sw.js (CACHE_NAME). Add an entry with every version
// that changes something people will notice, in plain Norwegian.

const WHATS_NEW = [
  { v: 181, date: "2027-01-01", items: [
    "Slå sammen poster: «Slå sammen med …» i ⋯-menyen på en post, eller «Slå sammen …» under Mulige duplikater i Rydd opp. Kjøp, banktrekk, fakturaer og bankregler flyttes til posten du beholder, og den andre slettes. Kan angres.",
    "Henter ikke Bankkobling noe, står det nå hvorfor: at kontoene er valgt av en annen person enn «Hvem er du» på enheten, eller på en annen enhet.",
  ] },
  { v: 180, date: "2027-01-01", items: [
    "Kredittkortfakturaer: Claude leser minstebeløpet, og du velger om du betaler hele beløpet eller minstebeløpet. Det du velger, blir beløpet på fakturaen og på regningen.",
    "Retter du beløpet i fakturavinduet før du lager en ny regning, får regningen nå det beløpet, ikke det fra fakturaen. Teksten om hva som lages, bruker navnet du har skrevet.",
  ] },
  { v: 179, date: "2027-01-01", items: [
    "Sjekklisten på lønningsdagen ba om hele månedens overføringer hver gang AAP kom, altså dobbelt så mye som trengs. Nå står bare denne utbetalingens del (halvparten når det kommer to i måneden), og det står hvor stor del det er av månedens sum.",
    "Ny bryter under Oppsett → Funksjoner: «Overfør fra sjekklisten». Slår du den av, kan ikke appen sende overføringer, og sjekklisten blir bare til å hake av.",
  ] },
  { v: 178, date: "2026-12-31", items: [
    "Kategoriene i Måned kan legges sammen: trykk på kategorinavnet, så står bare antall poster og summen mot budsjettet. «Skjul alle» og «Vis alle» øverst. Det huskes på enheten, uavhengig av Poster.",
  ] },
  { v: 177, date: "2026-12-30", items: [
    "Når SpareBank 1 bare sender kortlinjen («3270 10.12 NOK 181.40 REMA 1000 GRORUD»), leser appen nå butikken ut av den. Før fikk alle slike kjøp samme bankregel, så de havnet på samme post (for eksempel Mat), også Entur og overføringer til Revolut. Nå får hver butikk sin egen regel, og kjøpet heter «REMA 1000 GRORUD».",
    "Penger du setter inn på din egen Revolut med kortet, regnes som overføring mellom egne kontoer og føres ikke som et kjøp. Det du bruker, hentes jo fra Revolut.",
    "Under Oppsett → Rydd opp står de kjøpene som ble ført med den gamle regelen, i «Kjøp fra kortlinjen». Flytt det som står på feil post, slett det som ikke er et kjøp, og trykk «Resten ser riktig ut».",
  ] },
  { v: 176, date: "2026-12-28", items: [
    "Bankkontoene mistet tilknytningen når du valgte kontoer på en annen enhet (telefonen tok dem fra PC-en og omvendt). Nå henter alle enhetene dine som er logget inn i banken, og du slipper å velge kontoene på nytt.",
    "Søket i bankreglene under «Rydd opp» mistet fokus etter første bokstav, så vim-tastene tok resten. Nå kan du skrive vanlig.",
    "Under Bankkobling (og i Valuta) sto det «null» når noe ikke skulle vises, og datoen for Revolut-innloggingen fikk to punktum. Begge er rettet.",
  ] },
  { v: 175, date: "2026-12-28", items: [
    "Ny side under Oppsett: «Rydd opp». Den viser bankreglene (hvilken tekst fra banken som går til hvilken post), så du kan flytte eller slette dem. Den viser også beløp du har skrevet inn som overstyrer banken, poster uten aktivitet og poster med nesten samme navn.",
  ] },
  { v: 174, date: "2026-12-28", items: [
    "«Få tallene på plass» fyller ut beløpet for en post som står på 0 kr, når appen har sett hva den koster: fra en faktura, fra banken eller fra kjøp. Det står hvor tallet kommer fra, for eksempel «166 kr fra fakturaen for november 2026».",
  ] },
  { v: 173, date: "2026-12-27", items: [
    "En faktura som gjelder flere måneder (som en mobilregning med forrige måneds parkering og denne måneds abonnement), føres i måneden den forfaller, ikke i den første måneden i perioden.",
  ] },
  { v: 172, date: "2026-12-27", items: [
    "En mobilregning med Strex-kjøp, som EasyPark (hos Chili: «Kjøp av varer og innholdstjenester»), deles i abonnementet og parkeringen. Parkeringen kan da føres på sin egen post, mens mobilposten bare viser abonnementet.",
  ] },
  { v: 170, date: "2026-12-26", items: [
    "Knappene under «Fakturaer» følger fargene: «Merk betalt» er grønn på det som gjenstår, og «Ikke betalt» er dempet på det som er betalt.",
  ] },
  { v: 169, date: "2026-12-26", items: [
    "Under «Fakturaer» på en post ser du med en gang hva som er betalt: grønn stripe og «✓ Betalt» for betalte fakturaer, oransje for ubetalte og rød for forfalte.",
  ] },
  { v: 168, date: "2026-12-23", items: [
    "En faktura som lå på en slettet post, hindret at dokumentet kunne leses inn igjen («Dette dokumentet er lest inn før»). Nå teller bare fakturaer på poster som finnes.",
    "Er et dokument virkelig lest inn før, står det nå hvilken post det ligger på, og hvordan du flytter det.",
  ] },
  { v: 167, date: "2026-12-23", items: [
    "Sender du mer penger til noen som har et åpent «Penger ute hos …»-kort (for eksempel 300 kr og så 50 kr til), foreslår «Til godkjenning» å legge dem på samme kort, ikke lage et nytt.",
  ] },
  { v: 166, date: "2026-12-23", items: [
    "Navnet på kortet «Penger ute hos …» kan endres: trykk på navnet i overskriften. Det kom fra teksten på bankoverføringen og kunne bli «Privat».",
  ] },
  { v: 165, date: "2026-12-22", items: [
    "Merket «Ferdigmat og takeaway» heter nå bare «Ferdigmat». Det gjelder ferdigretter, posesuppe, frossenpizza og kioskmat, og takeaway når det er det.",
    "Spørsmålet om penger du har gitt noen til å handle for, sier nå hvem, hvor mye og når, og at du ikke trenger å gjøre noe hvis du handlet selv.",
  ] },
  { v: 164, date: "2026-12-22", items: [
    "Kvitteringsleseren foreslår bredere poster, som «Husholdning», «Hjem og interiør» eller «Gaver og jul», og ikke en egen post per vare (som «Cider»).",
    "Drikke fra butikken, også øl og cider, går på matposten. Den merkes «Alkohol», «Brus» og så videre, så du kan se hvor mye det er, uten egne poster.",
  ] },
  { v: 163, date: "2026-12-22", items: [
    "Forslagene om nye poster på en kvittering står hver for seg med luft imellom, og under hver knapp står varene den gjelder, for eksempel «for BOKSÅPNER, LYSRØR».",
  ] },
  { v: 162, date: "2026-12-22", items: [
    "Har du merket en faktura betalt før banken trakk den, blir trekket koblet til fakturaen når appen henter det, og erstatter merket ditt. Før havnet det under «betaling uten faktura».",
  ] },
  { v: 161, date: "2026-12-21", items: [
    "Delene av en faktura uten forfallsdato (som en AvtaleGiro-oversikt) trekkes samme dag: dagen én av postene har. Før kom bare postene med trekkdag med i «Snart», så summen ble for lav.",
  ] },
  { v: 160, date: "2026-12-21", items: [
    "Poster med en faktura trekkes på fakturaens forfallsdato. Før brukte «Snart» og «Igjen til neste utbetaling» dagen som sto på hver post, så deler av samme faktura kunne havne på ulike dager.",
  ] },
  { v: 159, date: "2026-12-21", items: [
    "Når Claude foreslår poster for betalinger fra banken, får den vite hvilken konto pengene gikk fra, og hva hver post vanligvis koster og betales fra. Samme mottaker, for eksempel en bank, kan få penger for ulike ting fra ulike kontoer.",
    "«Endre budsjettet?» er ikke lenger krysset av når én betaling er langt fra budsjettet. Det er oftere en delbetaling eller en ekstra innbetaling enn en ny pris.",
    "«Flytte postene til kontoen?» er ikke krysset av når det bare er Claude som har gjettet posten. Teksten sier nå tydeligere hva som skjer.",
    "Appen husker valgene dine per konto. Betaler du samme mottaker fra to kontoer, for eksempel et lån fra én konto og kredittkortet fra en annen, går betalingene fra hver konto til hver sin post.",
  ] },
  { v: 158, date: "2026-12-21", items: [
    "På en faktura som er delt på flere poster, heter knappen nå «Merk hele fakturaen betalt (8 poster)». Den har hele tiden merket alle delene på én gang; nå står det også.",
  ] },
  { v: 157, date: "2026-12-21", items: [
    "Krysset som sletter en konto, spør først: knappen blir rød og sier «Slett kontoen?», og du må trykke en gang til.",
    "Kredittkort er en egen kontotype. Kort fra banken blir det av seg selv, og en konto med Mastercard eller Visa i navnet får forslag om det i Oppsett → Kontoer. Kredittkort teller ikke med i «Igjen til neste utbetaling».",
  ] },
  { v: 156, date: "2026-12-21", items: [
    "Revolut-kontoer som bare het navnet ditt, heter nå «Revolut NOK», «Revolut EUR» og så videre. Det skjer neste gang appen henter fra banken.",
    "Kontoene i Bankkobling står i alfabetisk rekkefølge.",
    "Kobler du til banken på nytt, finner appen igjen kontoene fra forrige gang, også kort og Revolut-kontoer uten norsk kontonummer. Før ble de laget på nytt hver gang, og de gamle ble liggende igjen på 0 kr. Slike gamle kopier kan du slette med ✕ i Oppsett → Kontoer.",
    "Knapper som bare viser et symbol (✕, ↻, ‹ ›), sier hva de gjør når du holder musepekeren over dem.",
    "Krysset på en konto i Oppsett sletter kontoen. Nå får du beskjed når det skjer, med en Angre-knapp.",
  ] },
  { v: 155, date: "2026-12-21", items: [
    "Kontoer som bare het det fullstendige navnet ditt (fordi de ikke har eget navn i nettbanken), får nå navnet på kontotypen og de siste sifrene, for eksempel «BSU ··4521» eller «Sparekonto ··7712». Det skjer neste gang appen henter fra banken.",
    "Slike kontoer blir sparekonto og ikke brukskonto når de er BSU, sparekonto eller tomme, så de ikke teller med i «Igjen til neste utbetaling».",
  ] },
  { v: 154, date: "2026-12-21", items: [
    "Eksemplene i brukermanualen og i «Hva er nytt» er byttet ut med oppdiktede navn og tall.",
  ] },
  { v: 153, date: "2026-12-21", items: [
    "Notat på postene: skriv for eksempel «Olas telefon, her belastes også parkering». Notatet står under posten i Poster, og Søk finner det.",
  ] },
  { v: 152, date: "2026-12-21", items: [
    "Retting: en faktura du har slettet (for eksempel fordi den havnet på feil post), kan leses inn igjen. Før sa appen «Dette dokumentet er lest inn før».",
    "Faktura: får posten Claude foreslår fakturaer fra en annen avsender (ett mobilselskap, mens denne er fra et annet), velges «Ny regning» i stedet, og appen sier fra hvis du velger posten likevel.",
  ] },
  { v: 151, date: "2026-12-21", items: [
    "Penger tilbake på en regning: i gjennomgangen av banktransaksjoner kan du føre penger som kommer inn på en regning, for eksempel Norgespris fra nettselskapet på strømmen («Tilbake: Strøm»). Beløpet trekkes fra det regningen koster den måneden, også når fakturaen er lest inn.",
  ] },
  { v: 150, date: "2026-12-17", items: [
    "Betalinger kobles til fakturaen også når beløpet er 1–2 kroner unna, for eksempel når banken runder 1 499,60 til 1 500 kr. Da slipper du å koble AvtaleGiroen for hånd hver måned.",
  ] },
  { v: 149, date: "2026-12-16", items: [
    "Faktura: når «Ny regning» lager en post, kan du rette navnet før du lagrer. Appen foreslår et kort navn, for eksempel «Bilforsikring» i stedet for hele linjen med polisenummer.",
    "Faktura: velg hvilken konto de nye postene betales fra (for eksempel forsikringskontoen), så de ikke havner på brukskontoen.",
  ] },
  { v: 148, date: "2026-12-13", items: [
    "Leser du en faktura eller et abonnement med kamera- eller bildeknappen, får du nå «Legg inn som faktura». Da havner den på regningen sin (for eksempel eFaktura), ikke som et kjøp.",
  ] },
  { v: 147, date: "2026-12-13", items: [
    "Hent fra banken rett fra Oversikt: trykk «↻ hentet …» øverst i «Igjen til neste utbetaling». Knappen viser også når det sist ble hentet.",
    "I «Betalt med» heter gruppen under brukskontoene nå «Regnings- og sparekontoer».",
  ] },
  { v: 146, date: "2026-12-13", items: [
    "Faktura og abonnement lest av Claude får nå datoen pengene trekkes (forfallsdato eller trekkdato), ikke fakturadatoen.",
    "Retting: etter v144 kunne nye kjøp og poster uten konto havne på den alfabetisk første brukskontoen. Nå er det igjen hovedkontoen, den du la inn først.",
  ] },
  { v: 145, date: "2026-12-13", items: [
    "Kjøp: under «Betalt med» kan du nå også velge regnings- og sparekontoer (under «Andre kontoer»), for eksempel drivstoff betalt fra bilkontoen.",
  ] },
  { v: 144, date: "2026-12-13", items: [
    "Alt står nå alfabetisk med riktig norsk rekkefølge (Æ, Ø, Å til slutt): kontoer, sparemål, lån, kategorier og poster. I valglistene er postene samlet under kategorien sin.",
    "«Sorter» over listene med beløp: sparekontoer etter mest penger, kontoer etter saldo, sparemål etter nærmest målet, lån etter mest gjeld og poster etter beløp eller navn.",
  ] },
  { v: 143, date: "2026-12-13", items: [
    "Øremerkede penger som blir til overs (for eksempel 125 kr når Kari dekker huslånet), kan bli et sparemål: trykk «Lag sparemål» under regningen i «Overføringer og avsetning». Resten settes inn av seg selv hver måned pengene kommer, og står ikke i overføringslisten din.",
  ] },
  { v: 142, date: "2026-12-13", items: [
    "«Til godkjenning» og bankimporten: velg «Ny post …» for å lage en post rett fra transaksjonen. Penger fra noen i husstanden, for eksempel til huslånet, foreslås som «Fra <navn>» med vedkommende som eier.",
    "Øremerking: en inntekt kan betale en bestemt regning, for eksempel at Kari dekker huslånet. Da trekkes den fra det du må overføre til kontoen og sette av, og det som blir til overs, blir stående på kontoen. Velg «Øremerket til» på inntektsposten.",
  ] },
  { v: 141, date: "2026-12-13", items: [
    "«Hvem skylder hvem»: felles utgifter kan nå deles etter inntekt eller egen prosent i stedet for likt. Velg under «Felles deles» øverst på kortet.",
  ] },
  { v: 140, date: "2026-12-13", items: [
    "Retting: appen kunne ikke starte («can't convert undefined to object») på en enhet der en privat konto fra banken var låst med passord. Den starter nå, og den låste kontoen venter på passordet som før.",
  ] },
  { v: 139, date: "2026-12-13", items: [
    "«Til godkjenning» har nå knappen «Fjern duplikater» når samme transaksjon ser ut til å være hentet flere ganger (samme beløp innen tre dager og lik tekst). Den kan angres, og en ekte transaksjon som fjernes ved en feil, kommer tilbake ved neste henting.",
  ] },
  { v: 138, date: "2026-12-13", items: [
    "Retting: duplikater fra banken der også datoen eller teksten hadde endret seg (for eksempel Boliglån 6.12. og 7.12.), ryddes nå bort ved neste henting. Trykk «Hent nå» under Bankkobling for å rydde med en gang.",
  ] },
  { v: 137, date: "2026-12-13", items: [
    "Retting: når banken ga samme transaksjon en ny id ved hver henting, ble den tatt inn flere ganger (for eksempel lønna 11 ganger til godkjenning). Nå kjennes den igjen på dato, beløp og tekst, og duplikatene ryddes bort ved neste henting.",
    "Varsler: Oppsett sier nå tydelig når nettleseren bare viser varsler mens appen er åpen (for eksempel Vivaldi), og at Chrome også varsler når appen er lukket.",
  ] },
  { v: 136, date: "2026-12-13", items: [
    "Passordet for private poster: 1Password og andre passordbehandlere kan nå lage, lagre og fylle det inn (under navnet «Draupnir – deg»).",
  ] },
  { v: 135, date: "2026-12-13", items: [
    "Penger til noen som handler for deg: gir du sønnen 350 kr og han handler for 170, er det bare 170 kr som føres på posten. Resten vises som «Penger ute» på Oversikt til den er tilbake på konto, kontant, eller han får beholde den.",
  ] },
  { v: 134, date: "2026-12-13", items: [
    "Passordet for private poster krypterer nå også betalinger, fakturaer, bankregler og det banken henter fra dine private kontoer.",
    "Trykk «Vis» ved passordfeltet for å se det du skriver, så du ikke skriver feil.",
  ] },
  { v: 133, date: "2026-12-13", items: [
    "Lås dine private poster med passord (Oppsett → Personer): navn, kategori og hva som er kjøpt, krypteres før det forlater enhetene dine. Summene går fortsatt opp for de andre.",
    "Private poster og kjøp er nå skjult overalt for de andre i husstanden, også i butikkforslag, bankimporten og «Hvem skylder hva» (der står de som én sum per måned).",
  ] },
  { v: 130, date: "2026-12-13", items: [
    "Personvern (Oppsett → Hjelp): hva appen lagrer hvor, og hvem som kan se det.",
    "Husstanden kan slettes fra serveren under Administrer husstanden.",
    "Overfør rett fra sjekklisten på lønningsdagen, når SpareBank 1 er koblet til: bekreft beløp og kontoer, så sendes overføringen.",
  ] },
  { v: 128, date: "2026-12-13", items: [
    "Lån og gjeld (Spar): restgjeld, rente og når lånet er nedbetalt. Se hva det gir å betale litt ekstra hver måned, eller et engangsbeløp.",
    "Formue (Spar): sparekontoer og det dere eier, minus gjeld, med en kurve som fylles ut måned for måned.",
    "Månedsavslutningen: ubrukt budsjett kan tas med til neste måned på posten, for eksempel Mat +500 kr.",
    "Varsel om lav saldo: sett en grense under Oppsett → Varsler, så sier appen fra når «Igjen til neste utbetaling» går under den.",
    "Dette vinduet: etter en oppdatering ser du hva som er nytt. Det kan åpnes igjen under Oppsett → Hjelp.",
  ] },
  { v: 123, date: "2026-12-13", items: [
    "Kontoer og kort som heter nesten det samme, viser hva de er i listene, for eksempel «Revolut (kort ··1234)».",
    "Navnet på kontoer og kort kan endres ved å trykke på det i Oppsett → Kontoer.",
  ] },
  { v: 122, date: "2026-12-13", items: [
    "Én faktura kan fordeles på flere poster, for eksempel alle forsikringene på én faktura.",
    "Fakturaer med AvtaleGiro kjennes igjen og står under «Trekkes automatisk» i betalingslisten.",
  ] },
  { v: 120, date: "2026-12-12", items: [
    "Betalingsliste: velg mange fakturaer og purringer på en gang, så viser appen hva som faktisk skal betales.",
    "Betalinger fra banken kobles til fakturaene når KID eller kontonummer og beløp stemmer.",
  ] },
  { v: 117, date: "2026-12-11", items: [
    "Regning fra faktura: ta et skjermbilde eller velg en PDF av en faktura eller purring under Poster → Faktura.",
  ] },
];

const WHATS_NEW_SEEN = "draupnir-seen-version";

function openWhatsNew(entries = WHATS_NEW.slice(0, 5)) {
  document.getElementById("whatsNewBody").replaceChildren(...entries.map((e) => el("section", { class: "whats-new-entry" },
    el("h3", { class: "settings-sub", text: `Versjon ${e.v} · ${longDate(e.date)}` }),
    el("ul", {}, ...e.items.map((text) => el("li", { text }))))));
  const d = document.getElementById("whatsNewDialog");
  if (!d.open) d.showModal();
}

// Once per new version. A new, empty app has nothing «new»: it only notes the version.
function maybeShowWhatsNew() {
  if (document.body.classList.contains("app-locked")) { setTimeout(maybeShowWhatsNew, 1000); return; }
  const latest = WHATS_NEW[0].v;
  const seen = Number(localStorage.getItem(WHATS_NEW_SEEN)) || 0;
  if (seen >= latest) return;
  localStorage.setItem(WHATS_NEW_SEEN, String(latest));
  if (!seen && !Store.items().length) return;
  // Not seen before on this device: just the latest; else everything since
  openWhatsNew(seen ? WHATS_NEW.filter((e) => e.v > seen) : WHATS_NEW.slice(0, 1));
}

function initWhatsNew() {
  document.getElementById("whatsNewOk").addEventListener("click", () => document.getElementById("whatsNewDialog").close());
  document.getElementById("whatsNewBtn").addEventListener("click", () => openWhatsNew());
  setTimeout(maybeShowWhatsNew, 600);
}
