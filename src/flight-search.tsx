import { OriginAccessSettings } from './origin-access-settings';
import type { OriginAccess } from './origin-transfer';
import { FlightChainComparison, type SharedSearch } from './flight-chain-comparison';
import type { WalkLimit } from './model';
import { Temporal } from '@js-temporal/polyfill';
import { journeyInstant, type journeyDeadlines } from './journey-deadlines';
import { useState, type FormEvent } from 'react';
import { burntwoodAirports, flightAirportPairs, londonAirports, originAirports, servesBurntwood, ukAirports, type OriginAirport, type RoutedFlightOffer, type FlightResult, type UkAirport } from './flight-model';

const fi = {
  dateHint: 'Hakupäivät ehdotetaan takarajoista. Voit hakea aiempia päiviä vaihtamalla päivämäärää.',
  title: 'Hae lennot', destination: 'Britannian lentoasemat', departure: 'Menopäivä', returning: 'Paluupäivä',
  search: 'Hae meno-paluulennot', loading: 'Haetaan lentoja…', adult: 'Aikuiset', child: 'Lapset matkaseurueessa',
  max: 'Enintään 8 h suuntaansa', lap: 'Alle 2-vuotiaita sylissä', use: 'Valitse laskelmaan',
  select: 'Valittu laskelmaan', noOffers: 'Sopivia lentoja ei löytynyt.', unknown: 'Hinta avoin',
  source: 'Ignav-hintahavainto', verified: 'Havaittu hinta', unverified: 'Alustava hinta',
  invalid_search: 'Tarkista päivät ja matkaseurue. Täytä lasten iät yläpuolella. Alle 2-vuotias tarvitsee oman paikan tai sylipaikan.',
  flights_unavailable: 'Lentohaku aktivoituu, kun Ignav-avain ja maksuton käyttöraja on asetettu palvelimelle.',
  flights_quota: 'Lentohaku on keskeytetty käyttörajan vuoksi.',
  flights_upstream: 'Ignav-haku epäonnistui. Voit syöttää tiedot käsin.',
  hint: 'Hae valituilta lähtökentiltä usealle Britannian lentoasemalle samoilla matkapäivillä. Eri kenttiä yhdistävä haku kattaa enintään kolme kenttää kerrallaan.',
};
const en: typeof fi = {
  dateHint: 'Search dates are suggested from the deadlines. Change the date to search earlier days.',
  title: 'Search for flights', destination: 'UK airports', departure: 'Outbound date', returning: 'Return date',
  search: 'Find return flights', loading: 'Finding flights…', adult: 'Adults', child: 'Children in party',
  max: 'At most 8 hours each way', lap: 'Under-2s travelling on a lap', use: 'Use in comparison',
  select: 'Selected for comparison', noOffers: 'No matching flights found.', unknown: 'Price unknown',
  source: 'Fare observed by Ignav', verified: 'Observed price', unverified: 'Indicative price',
  invalid_search: 'Check the dates and passengers. Enter children’s ages above. Each infant needs a seat or a lap.',
  flights_unavailable: 'Flight search becomes available once an Ignav key and a free usage limit are set on the server.',
  flights_quota: 'Flight search is paused because of a usage limit.',
  flights_upstream: 'The Ignav search failed. You can enter flight details manually.',
  hint: 'Search from the selected origin airports to several UK airports for the same dates. Mixed-airport searches cover up to three airports at a time.',
};

type FlightError = 'invalid_search' | 'flights_unavailable' | 'flights_quota' | 'flights_upstream';

function flightDiagnostic(diagnostic: unknown, fi: boolean): string {
  if (!diagnostic || typeof diagnostic !== 'object') return '';
  const { stage, upstreamStatus } = diagnostic as { stage?: unknown; upstreamStatus?: unknown };
  if (stage === 'provider' && typeof upstreamStatus === 'number' && Number.isInteger(upstreamStatus) &&
      upstreamStatus >= 100 && upstreamStatus <= 599) return `Ignav HTTP ${upstreamStatus}`;
  if (stage === 'database') return fi ? 'Käyttölaskurin virhe' : 'Usage counter error';
  if (stage === 'connection') return fi ? 'Yhteysvirhe' : 'Connection error';
  if (stage === 'timeout') return fi ? 'Haku aikakatkaistiin' : 'Search timed out';
  if (stage === 'response') return fi ? 'Vastauksen käsittelyvirhe' : 'Response processing error';
  return '';
}

type Props = {
  sharedSearch: SharedSearch; walkLimit: WalkLimit; before: number | null; after: number | null; paymentRate: number | null;
  deadlines: ReturnType<typeof journeyDeadlines>; destinationDate: string;
  language: 'fi' | 'en-GB'; adults: number; childAges: string[];
  onSelect: (offer: RoutedFlightOffer) => void;
};

export function FlightSearch({ sharedSearch, walkLimit, before, after, paymentRate, deadlines, destinationDate, language, adults, childAges, onSelect }: Props) {
  const words = language === 'fi' ? fi : en;
  const fiLanguage = language === 'fi';
  const [origins, setOrigins] = useState<OriginAirport[]>(['HEL']);
  const [originAccess, setOriginAccess] = useState<Partial<Record<OriginAirport, OriginAccess>>>({});
  const [airports, setAirports] = useState<UkAirport[]>(['MAN', 'BHX']);
  const [mixed, setMixed] = useState(true);
  const airportPairs = flightAirportPairs(airports, mixed && airports.length <= 3);
  const queries = airportPairs.flatMap(pair => origins.map(originAirport => ({ ...pair, originAirport }))).slice(0, 9);
  const [departureOverride, setDeparture] = useState<string | null>(null);
  const [returnOverride, setReturnDate] = useState<string | null>(null);
  const departure = departureOverride ?? destinationDate;
  const returnDate = returnOverride ?? (deadlines?.returnBy != null
    ? Temporal.Instant.fromEpochMilliseconds(deadlines.returnBy).toZonedDateTimeISO('Europe/London').toPlainDate().toString() : '');
  const [limitDuration, setLimitDuration] = useState(true);
  const [lapChildren, setLapChildren] = useState(0);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ key: string; offers: (RoutedFlightOffer & { observedAt: string | null })[]; errors: string[] } | null>(null);
  const [selected, setSelected] = useState<RoutedFlightOffer | null>(null);
  const infants = childAges.filter(age => age !== '' && Number(age) < 2).length;
  const maxLap = Math.min(infants, adults);
  const lapInfants = Math.min(lapChildren, maxLap);
  const key = JSON.stringify([queries, departure, returnDate, adults, childAges, lapInfants]);
  const current = result?.key === key ? result : null;
  const offers = current?.offers.filter(offer => {
    if (limitDuration && (offer.outbound.minutes > 480 || offer.inbound.minutes > 480)) return false;
    try {
      return (deadlines?.destinationBy == null ||
          journeyInstant(offer.outbound.arrival, 'Europe/London').epochMilliseconds <= deadlines.destinationBy) &&
        (deadlines?.returnBy == null ||
          journeyInstant(offer.inbound.arrival, 'Europe/Helsinki').epochMilliseconds <= deadlines.returnBy);
    } catch {
      return false;
    }
  });
  const comparable = (offers ?? []).filter(offer => servesBurntwood(offer.outboundAirport) && servesBurntwood(offer.returnAirport));
  const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  const time = (local: string) => {
    const [day, hours] = local.split('T');
    return `${new Intl.DateTimeFormat(language, { day:'numeric', month:'numeric', timeZone:'UTC' }).format(new Date(day))} ${hours}`;
  };

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !queries.length || airportPairs.length * origins.length > 9) return;
    if (childAges.some(age => !age.trim()) || returnDate < departure) {
      setResult({ key, offers: [], errors: [words.invalid_search] });
      return;
    }
    setPending(true);
    setResult(null);
    setSelected(null);
    const offers: (RoutedFlightOffer & { observedAt: string | null })[] = [];
    const errors: string[] = [];
    try {
      for (const pair of queries) {
        try {
          const response = await fetch('/api/flights/search', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ originAirport: pair.originAirport, airport: pair.outboundAirport, returnAirport: pair.returnAirport, departure, returnDate,
              adults, childAges: childAges.map(Number), lapInfants }),
          });
          if (response.ok) {
            const data = await response.json() as FlightResult;
            offers.push(...data.offers.slice(0, 12).map(offer => ({ ...offer, ...pair, observedAt: data.observedAt })));
          } else {
            const { error: code, diagnostic } = await response.json() as { error?: FlightError; diagnostic?: unknown };
            const reason = code === 'invalid_search' || code === 'flights_unavailable' || code === 'flights_quota' ? code : 'flights_upstream';
            const detail = reason === 'flights_upstream' ? flightDiagnostic(diagnostic, fiLanguage) : '';
            errors.push(`${pair.originAirport} · ${pair.outboundAirport}/${pair.returnAirport} · ${words[reason]}${detail ? ` (${detail})` : ''}`);
            if (reason !== 'flights_upstream') break;
          }
        } catch {
          errors.push(`${pair.originAirport} · ${pair.outboundAirport}/${pair.returnAirport} · ${words.flights_upstream}`);
        }
      }
      setResult({ key, offers, errors });
    } finally {
      setPending(false);
    }
  }

  return <details className="transfer-settings">
    <summary>{words.title}</summary>
    <p className="note">{words.hint}</p>
    {destinationDate && <p className="note">{words.dateHint}</p>}
    <form onSubmit={search}>
      <fieldset disabled={pending || !deadlines}>
        <fieldset>
          <legend>{fiLanguage ? 'Lähtö- ja paluukenttä' : 'Home-side airport'}</legend>
          {(Object.keys(originAirports) as OriginAirport[]).map(code => <label className="work-checkbox" key={code}>
            <input type="checkbox" checked={origins.includes(code)} onChange={event =>
              setOrigins(event.target.checked ? [...origins, code] : origins.filter(value => value !== code))} />
            {originAirports[code]} ({code})</label>)}
          <p className="note">{fiLanguage ? 'Tallinnaan liitytään Helsingistä laivalla.' : 'Reach Tallinn by ferry from Helsinki.'}</p>
        </fieldset>
        <div className="fields">
          <fieldset>
            <legend>{words.destination}</legend>
            <button type="button" onClick={() => setAirports([...londonAirports])}>
              {fiLanguage ? 'Valitse Lontoon kuusi kenttää' : 'Select all six London airports'}</button>
            {[...new Set<UkAirport>([...burntwoodAirports, ...Object.keys(ukAirports) as UkAirport[]])].map(code =>
              <label className="work-checkbox" key={code}><input type="checkbox" checked={airports.includes(code)}
                disabled={airports.length >= 9 && !airports.includes(code)}
                onChange={event => setAirports(event.target.checked ? [...airports, code] : airports.filter(value => value !== code))} />
                {ukAirports[code]} ({code})</label>)}
          </fieldset>
          <label>{words.departure}<input type="date" required value={departure} onChange={event => setDeparture(event.target.value)} /></label>
          <label>{words.returning}<input type="date" required min={departure || undefined} value={returnDate} onChange={event => setReturnDate(event.target.value)} /></label>
          {infants > 0 && <label>{words.lap}<select value={lapInfants} onChange={event => setLapChildren(Number(event.target.value))}>
            {Array.from({ length: maxLap + 1 }, (_, count) => <option key={count}>{count}</option>)}
          </select></label>}
        </div>
        {airports.length > 1 && <label className="work-checkbox"><input type="checkbox" checked={mixed && airports.length <= 3} disabled={airports.length > 3}
          onChange={event => setMixed(event.target.checked)} />
          {fiLanguage ? 'Eri lentoasema menossa ja paluussa sallittu' : 'Allow different outbound and return airports'}</label>}
        {airports.length > 3 && <p className="note">{fiLanguage
          ? 'Tässä haussa meno ja paluu käyttävät samaa lentoasemaa. Valitse enintään kolme kenttää, jos haluat yhdistellä niitä.'
          : 'This search uses the same airport in each direction. Select up to three airports to compare mixed pairs.'}</p>}
        <p className="note">{fiLanguage ? 'Ignav-hakuja enintään' : 'Maximum Ignav searches'} {queries.length}</p>
        {airportPairs.length * origins.length > 9 && <p className="note">{fiLanguage
          ? 'Tähän hakuun mahtuu yhdeksän yhdistelmää. Rajaa valintoja, jotta kaikki valitut kentät mahtuvat hakuun.'
          : 'This search allows nine combinations. Narrow your selections to include every chosen airport.'}</p>}
        <p className="note">{words.adult} {adults} · {words.child} {childAges.length}</p>
        <button className="submit" type="submit" disabled={!queries.length || airportPairs.length * origins.length > 9}>{words.search}</button>
      </fieldset>
    </form>
    <label className="flight-duration"><input type="checkbox" checked={limitDuration} onChange={event => setLimitDuration(event.target.checked)} />{words.max}</label>
    <OriginAccessSettings origins={origins} values={originAccess} fi={fiLanguage}
      onChange={(code, access) => setOriginAccess(previous => ({ ...previous, [code]: access }))} />
    <p role="status" className="note">{pending ? words.loading : offers?.length === 0 && !current?.errors.length ? words.noOffers : ''}</p>
    {current?.errors.map((error, index) => <p role="status" className="error" key={index}>{error}</p>)}
    {offers && offers.length > 0 && <>
      <p className="note">{words.source}</p>
      {comparable.length > 0 && <FlightChainComparison key={JSON.stringify([key, comparable])}
        offers={comparable} originAccess={originAccess} sharedSearch={sharedSearch} adults={adults} childAges={childAges}
        walkLimit={walkLimit} before={before} after={after} paymentRate={paymentRate} deadlines={deadlines} language={language} />}
      {comparable.length < offers.length && <p className="note">{fiLanguage
        ? 'Burntwoodin automaattiset liitynnät kattavat Manchesterin, Birminghamin, East Midlandsin ja Lontoon kentät. Muiden kenttien liitynnät voi täydentää käsin.'
        : 'Automatic Burntwood transfers cover Manchester, Birmingham, East Midlands and the London airports. Transfers for other airports can be entered manually.'}</p>}
      {offers.map((offer, index) => <article className="route" key={index}>
        <strong>{offer.price ? new Intl.NumberFormat(language, { style:'currency', currency:offer.price.currency }).format(offer.price.amount) : words.unknown}</strong>
        {offer.price && <small> · {offer.price.status === 'verified' ? words.verified : words.unverified}</small>}
        {offer.observedAt && <small> · {new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Helsinki' }).format(new Date(offer.observedAt))}</small>}
        <p>{offer.originAirport}–{offer.outboundAirport} · {time(offer.outbound.departure)} – {time(offer.outbound.arrival)} · {duration(offer.outbound.minutes)} · {offer.outbound.numbers.filter(Boolean).join(', ')}</p>
        <p>{offer.returnAirport}–{offer.originAirport} · {time(offer.inbound.departure)} – {time(offer.inbound.arrival)} · {duration(offer.inbound.minutes)} · {offer.inbound.numbers.filter(Boolean).join(', ')}</p>
        {offer.originAirport === 'HEL' && <button type="button" disabled={selected === offer} onClick={() => { setSelected(offer); onSelect(offer); }}>{selected === offer ? words.select : words.use}</button>}
      </article>)}
    </>}
  </details>;
}
