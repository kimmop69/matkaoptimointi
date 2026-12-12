import { useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { AddressLocation, ApiError, Direction, HslResult, Itinerary, Search, StopIdentifiers, WalkLimit } from './model';
import { parseTravelProfile, readTravelProfile, saveTravelProfile, type TravelProfile } from './travel-profile';
import { TransferComparison } from './transfer-comparison';
import './style.css';

const fi = {
  loadProfile: 'Tuo matkaprofiili', clearProfile: 'Poista matkaprofiili',
  profileError: 'Matkaprofiilia ei voitu lukea.', profileSession: 'Matkaprofiili on käytössä tässä istunnossa. Selain ei tallentanut muutosta.',
  resolveHome: 'Valitse kodin osoite HSL-osoitehaussa ennen Suomen siirtymien hakemista.',
  title: 'Vuosaari–Helsinki-Vantaa', reverseTitle: 'Helsinki-Vantaa–Vuosaari', brand: 'Matkaoptimointi', form: 'Hae HSL-yhteys', direction: 'Matkan suunta',
  addressFrom: 'Lähtöosoite', addressTo: 'Paluuosoite', addressPlaceholder: 'Katuosoite ja kunta', findAddress: 'Etsi osoite',
  searchingAddress: 'Etsitään osoitetta…', noAddresses: 'Osoitteita ei löytynyt. Tarkista katunumero ja kunta.',
  chooseAddress: 'Valitse hakutulos ennen reittihakua.', addressError: 'Osoitehaku ei onnistunut. Kokeile uudelleen.',
  defaultAddress: 'Oletuksena Vuosaaren metroasema.', clearAddress: 'Palauta metroasema', copyAddress: 'Käytä lähtöosoitetta',
  date: 'Saapumispäivä', time: 'Perillä viimeistään', reverseDate: 'Lähtöpäivä', reverseTime: 'Lähde aikaisintaan', timezone: 'Ajat ovat Suomen aikaa.',
  adults: 'Aikuiset', children: 'Lapset', age: 'Lapsen ikä', search: 'Hae yhteydet', searching: 'Haetaan yhteyksiä…',
  results: 'Reittivaihtoehdot', noResults: 'Yhtään hakuehdot täyttävää yhteyttä ei löytynyt.',
  walkLimit: 'Pisin sallittu yhtäjaksoinen kävely',
  price: 'Koko seurueen hinta', unknown: 'Avoin', singleTicket: 'Kertaliput HSL-sovelluksessa', tariffSource: 'Hinnasto', walking: 'Kävelyä', change: 'Vaihtoja', minutes: 'min',
  details: 'Matkaetapit', boarding: 'Nouse', alighting: 'Jää pois', stopCode: 'Pysäkkitunnus', platform: 'Laituri', railPlatform: 'Raide', towards: 'Suunta', source: 'Reittitiedot Digitransitista. Ajat ovat aikataulun mukaisia.',
  invalid_search: 'Tarkista päivä, kellonaika ja matkustajien iät. Kesäajan vaihtuessa osa kellonajoista voi olla yksiselitteisesti määrittelemättä.',
  unavailable: 'Reittihaku ei ole vielä käytettävissä tässä ympäristössä.',
  upstream_rate_limit: 'Reittipalvelun käyttöraja täyttyi. Kokeile myöhemmin.',
  upstream_error: 'Reittipalvelu ei vastannut. Kokeile myöhemmin.',
  walkOmitted: 'Reittejä jätettiin pois kävelymatkan tai puuttuvan kävelymatkatiedon vuoksi.',
  modes: { WALK: 'Kävely', BUS: 'Bussi', RAIL: 'Juna', SUBWAY: 'Metro', TRAM: 'Raitiovaunu', FERRY: 'Lautta' },
};
const en: typeof fi = {
  loadProfile: 'Import travel profile', clearProfile: 'Remove travel profile',
  profileError: 'Could not read the travel profile.', profileSession: 'The change applies to this session. The browser could not save it.',
  resolveHome: 'Select the home address in the HSL address search before searching for transfers in Finland.',
  title: 'Vuosaari–Helsinki Airport', reverseTitle: 'Helsinki Airport–Vuosaari', brand: 'Travel Optimiser', form: 'Find an HSL route', direction: 'Journey direction',
  addressFrom: 'Starting address', addressTo: 'Return address', addressPlaceholder: 'Street address and town', findAddress: 'Find address',
  searchingAddress: 'Finding addresses…', noAddresses: 'No addresses found. Check the building number and town.',
  chooseAddress: 'Select an address before searching for routes.', addressError: 'Address search failed. Try again.',
  defaultAddress: 'The default is Vuosaari metro station.', clearAddress: 'Use the metro station', copyAddress: 'Use starting address',
  date: 'Arrival date', time: 'Arrive by', reverseDate: 'Departure date', reverseTime: 'Depart no earlier than', timezone: 'Times are in Finnish local time.',
  adults: 'Adults', children: 'Children', age: 'Child’s age', search: 'Find routes', searching: 'Finding routes…',
  results: 'Routes', noResults: 'No routes matched your search.',
  walkLimit: 'Maximum continuous walk',
  price: 'Fare for the whole party', unknown: 'Unknown', singleTicket: 'Single tickets in the HSL app', tariffSource: 'Fare table', walking: 'Walking', change: 'Changes', minutes: 'min',
  details: 'Journey legs', boarding: 'Board', alighting: 'Alight', stopCode: 'Stop code', platform: 'Platform', railPlatform: 'Platform', towards: 'Towards', source: 'Routes from Digitransit. Times are scheduled.',
  invalid_search: 'Check the date, time and travellers’ ages. Some local times are ambiguous or unavailable when the clocks change.',
  unavailable: 'Route search is not available in this environment yet.',
  upstream_rate_limit: 'The route planner’s usage limit was reached. Try again later.',
  upstream_error: 'The route planner did not respond. Try again later.',
  walkOmitted: 'Some routes were omitted because their walking distance exceeded the limit or was unknown.',
  modes: { WALK: 'Walk', BUS: 'Bus', RAIL: 'Train', SUBWAY: 'Metro', TRAM: 'Tram', FERRY: 'Ferry' },
};
const timezone = 'Europe/Helsinki';
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

function Stop({ action, name, stop, mode, words }: {
  action: string; name: string; stop: StopIdentifiers | null; mode: string; words: typeof fi;
}) {
  const identifiers = [
    stop?.code && `${words.stopCode} ${stop.code}`,
    stop?.platformCode && `${mode === 'RAIL' ? words.railPlatform : words.platform} ${stop.platformCode}`,
  ].filter(Boolean);
  return (
    <span className="leg-stop">
      <b>{action}</b> {name || '–'}
      {identifiers.length > 0 && <small>{identifiers.join(' · ')}</small>}
    </span>
  );
}

function Route({ route, words, lang }: { route: Itinerary; words: typeof fi; lang: string }) {
  const format = new Intl.DateTimeFormat(lang, {
    timeZone: timezone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const time = (value: string) => format.format(new Date(value));
  const fare = route.fare;
  const euro = new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' });
  return (
    <article className="route">
      <h3>{time(route.departure)} – {time(route.arrival)}</h3>
      <p>{route.durationMinutes} {words.minutes} · {words.change} {route.changes} · {words.walking} {route.walkingMetres === null ? words.unknown : `${Math.round(route.walkingMetres)} m`}</p>
      <p>{words.price} <strong>{fare.status === 'published_tariff' ? euro.format(fare.amountEur) : words.unknown}</strong></p>
      {fare.status === 'published_tariff' && <p className="note">
        {words.singleTicket} · {fare.zones} · <a href={fare.source} target="_blank" rel="noreferrer">{words.tariffSource}</a>
      </p>}
      <details>
        <summary>{words.details}</summary>
        <ol>{route.legs.map((leg, index) => (
          <li key={index}>
            <strong>
              {words.modes[leg.mode as keyof typeof words.modes] ?? leg.mode}
              {leg.line?.shortName && ` ${leg.line.shortName}`}
            </strong>
            {leg.line?.longName && leg.line.longName !== leg.line.shortName && <span className="note">{leg.line.longName}</span>}
            {leg.line?.headsign && leg.line.headsign !== leg.line.longName && <span className="note">{words.towards} {leg.line.headsign}</span>}
            {leg.fromStop || leg.toStop ? <>
              <Stop action={words.boarding} name={leg.from} stop={leg.fromStop} mode={leg.mode} words={words} />
              <Stop action={words.alighting} name={leg.to} stop={leg.toStop} mode={leg.mode} words={words} />
            </> : <span>{leg.from || '–'} – {leg.to || '–'}</span>}
            <span>{time(leg.departure)} – {time(leg.arrival)}</span>
          </li>
        ))}</ol>
      </details>
    </article>
  );
}

function App() {
  const [profile, setProfile] = useState(readTravelProfile);
  const [profileVersion, setProfileVersion] = useState(0);
  const [profileStatus, setProfileStatus] = useState<'profileError' | 'profileSession' | null>(null);
  function applyProfile(next: TravelProfile | null) {
    setProfile(next);
    setProfileVersion(version => version + 1);
    setProfileStatus(saveTravelProfile(next) ? null : 'profileSession');
  }
  async function importProfile(file: File) {
    try {
      applyProfile(parseTravelProfile(JSON.parse(await file.text())));
    } catch {
      setProfileStatus('profileError');
    }
  }
  return <TravelApp key={profileVersion} profile={profile} profileStatus={profileStatus}
    onImport={importProfile} onClear={() => applyProfile(null)} />;
}

function TravelApp({ profile, profileStatus, onImport, onClear }: {
  profile: TravelProfile | null; profileStatus: 'profileError' | 'profileSession' | null;
  onImport: (file: File) => Promise<void>; onClear: () => void;
}) {
  const [language, setLanguage] = useState<'fi' | 'en-GB'>('fi');
  const words = language === 'fi' ? fi : en;
  const [direction, setDirection] = useState<Direction>('to_airport');
  const outbound = direction === 'to_airport';
  const [addresses, setAddresses] = useState<Record<Direction, AddressLocation | null>>({ to_airport: null, from_airport: null });
  const selectedAddress = addresses[direction];
  const [addressQuery, setAddressQuery] = useState(profile?.homeAddress ?? '');
  const [homeConfirmed, setHomeConfirmed] = useState(!profile);
  const [addressMatches, setAddressMatches] = useState<AddressLocation[] | null>(null);
  const [addressPending, setAddressPending] = useState(false);
  const [addressFailed, setAddressFailed] = useState(false);
  const needsSelection = Boolean(addressQuery.trim() && addressQuery.trim() !== selectedAddress?.label);
  const [date, setDate] = useState(today);
  const [time, setTime] = useState('10:00');
  const [adults, setAdults] = useState(profile?.adults.length ?? 1);
  const [childAges, setChildAges] = useState<string[]>(profile?.childAges.map(String) ?? []);
  const [walkLimit, setWalkLimit] = useState<WalkLimit>(500);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<HslResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  function changeLanguage(next: typeof language) {
    document.documentElement.lang = next;
    setLanguage(next);
  }
  function setAddress(address: AddressLocation | null) {
    if (profile && addressQuery.trim() === profile.homeAddress.trim()) {
      setAddresses({ to_airport: address, from_airport: address });
    } else {
      setAddresses(current => ({ ...current, [direction]: address }));
    }
    if (direction === 'to_airport' || addressQuery.trim() === profile?.homeAddress.trim()) setHomeConfirmed(true);
    setAddressQuery(address?.label ?? '');
    setAddressMatches(null);
    setAddressFailed(false);
    setResult(null);
    setError(null);
  }

  async function lookupAddress() {
    if (addressPending || addressQuery.trim().length < 3) return;
    setAddressPending(true);
    setAddressMatches(null);
    setAddressFailed(false);
    try {
      const response = await fetch('/api/hsl/addresses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: addressQuery.trim(), nationwide: true, language: language === 'fi' ? 'fi' : 'en' }),
      });
      if (!response.ok) throw new Error('Address search failed');
      setAddressMatches((await response.json()).matches as AddressLocation[]);
    } catch {
      setAddressFailed(true);
    } finally {
      setAddressPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || addressPending || needsSelection) return;
    setError(null);
    setResult(null);
    setPending(true);
    const search: Search = { direction, date, time, adults, walkLimit, childAges: childAges.map(Number), address: selectedAddress ?? undefined };
    try {
      const response = await fetch('/api/hsl/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(search),
      });
      const reply = await response.json();
      if (response.ok) setResult(reply as HslResult);
      else {
        const knownErrors: ApiError[] = ['invalid_search', 'unavailable', 'upstream_rate_limit', 'upstream_error'];
        setError(knownErrors.includes(reply.error) ? reply.error : 'upstream_error');
      }
    } catch {
      setError('upstream_error');
    } finally {
      setPending(false);
    }
  }

  return <>
    <header>
      <div className="frame header">
        <span>{words.brand}</span>
        <div className="languages">
          <button type="button" lang="fi" aria-label="Suomi" aria-pressed={language === 'fi'} onClick={() => changeLanguage('fi')}>FI</button>
          <button type="button" lang="en-GB" aria-label="English (UK)" aria-pressed={language === 'en-GB'} onClick={() => changeLanguage('en-GB')}>EN</button>
        </div>
      </div>
    </header>
    <main className="frame">
      <h1>{selectedAddress ? words.form : outbound ? words.title : words.reverseTitle}</h1>
      <details className="panel">
        <summary>{words.loadProfile}</summary>
        <label>{words.loadProfile}<input type="file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void onImport(file);
        }} /></label>
        {profile && <button type="button" onClick={onClear}>{words.clearProfile}</button>}
        {profileStatus && <p role="status">{words[profileStatus]}</p>}
      </details>
      {!homeConfirmed && <p className="note">{words.resolveHome}</p>}
      <form className="panel" aria-labelledby="form-title" onSubmit={submit}>
        <h2 id="form-title">{selectedAddress?.label ?? words.form}</h2>
        <fieldset disabled={pending || addressPending}>
          <label className="direction-field">{words.direction}
            <select value={direction} onChange={event => {
              const next = event.target.value as Direction;
              setDirection(next);
              setAddressQuery(addresses[next]?.label ?? (!homeConfirmed ? profile?.homeAddress ?? '' : ''));
              setAddressMatches(null);
              setAddressFailed(false);
              setResult(null);
              setError(null);
            }}>
              <option value="to_airport">{language === 'fi' ? 'Helsinki-Vantaalle' : 'To Helsinki Airport'}</option>
              <option value="from_airport">{language === 'fi' ? 'Helsinki-Vantaalta' : 'From Helsinki Airport'}</option>
            </select>
          </label>
          <div className="address-field">
            <label>{outbound ? words.addressFrom : words.addressTo}
              <input type="search" autoComplete="off" maxLength={120} placeholder={words.addressPlaceholder}
                value={addressQuery} onChange={event => {
                  const value = event.target.value;
                  if (!value.trim()) {
                    setAddress(null);
                    return;
                  }
                  setAddressQuery(value);
                  setAddressMatches(null);
                  setAddressFailed(false);
                  setResult(null);
                }} onKeyDown={event => {
                  if (event.key === 'Enter' && needsSelection) {
                    event.preventDefault();
                    void lookupAddress();
                  }
                }} />
            </label>
            <div className="address-actions">
              <button type="button" disabled={!needsSelection || addressQuery.trim().length < 3} onClick={() => void lookupAddress()}>{words.findAddress}</button>
              {!outbound && addresses.to_airport && <button type="button" onClick={() => setAddress(addresses.to_airport)}>{words.copyAddress}</button>}
              {(selectedAddress || addressQuery) && <button type="button" onClick={() => setAddress(null)}>{words.clearAddress}</button>}
            </div>
            <p className="note" role="status">{addressPending ? words.searchingAddress
              : addressMatches?.length === 0 ? words.noAddresses
              : needsSelection ? words.chooseAddress
              : !selectedAddress ? words.defaultAddress : ''}</p>
            {addressFailed && <p className="note" role="alert">{words.addressError}</p>}
            {addressMatches && addressMatches.length > 0 && <ul className="address-matches">
              {addressMatches.map(match => <li key={match.label}><button type="button" onClick={() => setAddress(match)}>{match.label}</button></li>)}
            </ul>}
          </div>
          <div className="fields">
            <label>{outbound ? words.date : words.reverseDate}<input required type="date" min={today} value={date} onChange={event => setDate(event.target.value)} /></label>
            <label>{outbound ? words.time : words.reverseTime}<input required type="time" value={time} onChange={event => setTime(event.target.value)} /></label>
            <label>{words.adults}
              <select value={adults} onChange={event => setAdults(Number(event.target.value))}>
                {Array.from({ length: 9 - childAges.length }, (_, index) => index + 1).map(count => <option key={count}>{count}</option>)}
              </select>
            </label>
            <label>{words.children}
              <select value={childAges.length} onChange={event => setChildAges(Array.from({ length: Number(event.target.value) }, (_, index) => childAges[index] ?? ''))}>
                {Array.from({ length: 10 - adults }, (_, index) => index).map(count => <option key={count}>{count}</option>)}
              </select>
            </label>
            {childAges.map((age, index) => <label key={index}>
              {words.age} {index + 1}
              <input required type="number" min="0" max="17" step="1" value={age} onChange={event => {
                const value = event.target.value;
                setChildAges(ages => ages.map((current, position) => position === index ? value : current));
              }} />
            </label>)}
          </div>
          <label>{words.walkLimit}<select aria-label={words.walkLimit} value={walkLimit} onChange={event => {
            setWalkLimit(event.target.value === '750' ? 750 : 500);
            setResult(null);
            setError(null);
          }}><option value="500">500 m</option><option value="750">750 m</option></select></label>
          <p className="note">{words.timezone}</p>
          <button className="submit" type="submit" disabled={needsSelection}>{words.search}</button>
        </fieldset>
      </form>
      <div role="status">{pending && <p>{words.searching}</p>}</div>
      {error && <p className="panel error" role="alert">{words[error]}</p>}
      {result && <section className="panel" aria-labelledby="result-title">
        <h2 id="result-title">{words.results}</h2>
        <p className="note">{words.source}</p>
        {result.omittedForWalking > 0 && <p className="note">{words.walkOmitted}</p>}
        {result.itineraries.length === 0 && <p>{words.noResults}</p>}
        {result.itineraries.map((route, index) => <Route key={index} route={route} words={words} lang={language} />)}
      </section>}
      <TransferComparison profile={profile} homeConfirmed={homeConfirmed} walkLimit={walkLimit} language={language} adults={adults} childAges={childAges}
        outboundAddress={addresses.to_airport} inboundAddress={addresses.from_airport} />
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
