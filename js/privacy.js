// Personvern: what Draupnir stores where, and who sees it. Oppsett → Hjelp →
// Personvern. Keep it true to the code: when a feature sends data somewhere
// new (a server, an API), it goes in here, in plain Norwegian.

const PRIVACY_UPDATED = "2026-12-21";

const PRIVACY = `
  <p><b>Kort fortalt:</b> budsjettet ditt ligger på enheten din. Draupnir har ingen brukerkontoer, ingen sporing, ingen annonser og ingen analyse av hvordan du bruker appen. Data sendes bare et sted når du selv slår på noe som trenger det, og alt under det står her.</p>

  <h3>På enheten</h3>
  <ul>
    <li>Databasen (poster, beløp, kontoer, fakturaer, lån, kvitteringer og bilder) og sikkerhetskopiene ligger i nettleserens lagring for appen (IndexedDB).</li>
    <li>Innstillinger for denne enheten ligger i nettleserens localStorage. Der ligger også nøkler du har lagt inn: Claude-nøkkelen, nøkler til banken og Dropbox, og husstandsnøkkelen. De synkes aldri, og de står ikke i databasen.</li>
    <li>Applåsen (PIN og fingeravtrykk) bor bare på enheten. PIN-koden lagres som en hash, ikke som den er.</li>
    <li>Varsler lages av appen på enheten. Det finnes ingen varselserver.</li>
  </ul>

  <h3>Husstand (valgfritt)</h3>
  <p>Deler dere budsjettet i en husstand, går databasen og bildene til Draupnirs egen synkserver (Cloudflare). Alt krypteres på enheten før det sendes (AES-GCM, 256 bit), filnavnene også. Nøkkelen står bare i invitasjonslenken og på enhetene deres, så serveren kan ikke lese noe av det. Den lagrer de krypterte filene og en hash av tilgangsnøkkelen.</p>
  <p>Når en husstand lages, kan Cloudflare Turnstile sjekke at det ikke er en robot som gjør det. Da lastes et skript fra Cloudflare akkurat i det øyeblikket, og Cloudflare ser noe om nettleseren din for å avgjøre det. Det brukes ikke til noe annet.</p>
  <p>Under <i>Administrer husstanden</i> kan du slette husstanden fra serveren. Da er alt der borte for alle, mens dataene blir liggende på enhetene.</p>

  <h3>Private poster</h3>
  <p>En privat post vises bare for eieren. De andre i husstanden ser bare «Privat – navn» med summen, og kjøpene på posten er skjult overalt i appen. Uten passord er det diskresjon: postene ligger lesbart i den delte databasen.</p>
  <p>Låser du dine private poster med et passord (Oppsett → Personer), krypteres alt som sier hva postene er og hva som er betalt, før det forlater enhetene dine (AES-GCM, nøkkel fra passordet med PBKDF2): navn, kategori og notat på postene; butikk, kvitteringslinjer og bilde på kjøpene; tekst, mottaker og KID på betalinger og fakturaer; bankreglene; det banken har hentet fra dine private kontoer; og hvem du har gitt penger til å handle fra dem. Id-er som før ble laget av bankteksten, blir tilfeldige. Beløpene står åpne, så summene går opp for de andre. Glemt passord betyr at det krypterte er borte for godt.</p>
  <p>Det som ble lagret før du slo på passordet, har de andre fra før, og det kan ligge igjen i gamle sikkerhetskopier. Det gjelder også id-ene til de radene. Kjøp fra en felles konto ser begge i nettbanken uansett.</p>

  <h3>Dropbox (valgfritt)</h3>
  <p>Kobler du til Dropbox, lagres databasen og sikkerhetskopiene i mappen <i>Apps/draupnir</i> i din Dropbox. Der er de <b>ikke</b> kryptert av Draupnir, så de er beskyttet som resten av Dropboxen din. Appen får bare tilgang til sin egen mappe. Koble fra under Oppsett, og slett mappen i Dropbox hvis du vil ha dem bort.</p>

  <h3>Claude (valgfritt)</h3>
  <p>Kvitteringer, fakturaer og skjermbilder av kontoutskrifter leses av Claude fra Anthropic, med din egen API-nøkkel. Bildet eller PDF-en sendes rett fra enheten til Anthropic, sammen med navnene og kategoriene på postene dine, så Claude kan foreslå hvor kjøpet hører hjemme. Ingenting sendes før du selv velger et bilde. Anthropic bruker etter sine vilkår ikke data fra API-et til å trene modeller. Se Anthropics personvernerklæring for hvor lenge de tar vare på det.</p>

  <h3>Bankkobling (valgfritt)</h3>
  <p>Henter appen transaksjoner fra banken (SpareBank 1 direkte, andre banker gjennom Enable Banking), går kallene gjennom Draupnirs server, fordi bankene ikke tar imot kall rett fra en nettleser. Serveren sender dem bare videre og lagrer ingenting. Banknøklene blir liggende på enheten din. Transaksjonene havner i databasen din, og videre til husstanden eller Dropbox hvis du bruker det.</p>
  <p>Overføringer mellom egne kontoer sendes bare når du har bekreftet hver enkelt.</p>

  <h3>Annet</h3>
  <ul>
    <li><b>Valutakurser</b> hentes fra Norges Bank. Det sendes ingenting om deg.</li>
    <li><b>Appen</b> lastes fra GitHub Pages. Som alle nettsider ser GitHub og Cloudflare (for synkserveren) IP-adressen din og tidspunktet. Serverens tekniske logger kan inneholde husstandens id, som er et tilfeldig tall og ikke noe navn.</li>
    <li><b>Ingen informasjonskapsler</b> for sporing, og ingenting selges eller deles med andre.</li>
  </ul>

  <h3>Dine data</h3>
  <ul>
    <li><b>Se og ta med deg:</b> Oppsett → Eksport gir alt som regneark (CSV) eller som databasefil.</li>
    <li><b>Slette:</b> slett husstanden fra serveren (over), koble fra Dropbox og banken, og fjern appen fra enheten. Da er dataene borte fra Draupnir.</li>
    <li><b>Spørsmål:</b> Draupnir er åpen kildekode. Alt over kan sjekkes i koden, og spørsmål kan stilles som en sak på GitHub (lenken står under Hjelp).</li>
  </ul>
`;

function openPrivacy() {
  document.getElementById("privacyBody").innerHTML = PRIVACY;
  document.getElementById("privacyUpdated").textContent = `Sist endret ${longDate(PRIVACY_UPDATED)}`;
  document.getElementById("privacyDialog").showModal();
}

function initPrivacy() {
  document.getElementById("privacyBtn").addEventListener("click", openPrivacy);
  document.getElementById("closePrivacyBtn").addEventListener("click", () => document.getElementById("privacyDialog").close());
}
