import type { TravelProfile } from './travel-profile';
import { useState, type ChangeEvent } from 'react';
import { nonNegative } from './transfer-cost';
import { manualTransfer, paidLeaveDates, separateTransfers, workImpacts, type Place, type WorkImpact } from './workdays';
import type { FinnishPair } from './journey';
import type { AddressLocation, HslResult, Itinerary, Search, WalkLimit } from './model';

const fi = {
  title: 'Työaika ja erilliset siirtymät',
  enabled: 'Huomioi matkustajien työpäivät',
  adult: 'Aikuinen', working: 'Huomioi tämän aikuisen työpäivät',
  remote: 'Työskentelee etänä kotoa', paidLeave: 'Palkallinen vapaa',
  chooseDates: 'Siirrä ensin Suomen lentoasema-ajat vertailuun, jotta työpäivät näkyvät.',
  noWorkdays: 'Tällä matkalla ei ole työpäiviä.',
  start: 'Työpäivä alkaa', end: 'Työpäivä päättyy', daily: 'Palkattoman työpäivän ansionmenetys (€)',
  split: 'Syötä erilliset kotisiirtymät',
  findAddress: 'Hae osoite', selectAddress: 'Valitse hakutulos', noAddress: 'Osoitetta ei löytynyt.',
  findRoute: 'Hae HSL-yhteys', busy: 'Haetaan…', failed: 'Haku epäonnistui.', noRoute: 'Sopivaa HSL-yhteyttä ei löytynyt.',
  child: 'Lapsi', other: 'Muu osoite', address: 'Osoite', auto: 'Koti, tarvittaessa työpaikka',
  commute: 'Työpaikan ja muun osoitteen välinen aika (min)',
  missing: 'Täydennä valitun osoitteen siirtymäaika ja osoite koko matkan vertailua varten.',
  help: 'Syötä ovelta terminaaliin ja takaisin tarvittavat ajat sekä matkustajan hinnat. Jos matkustajat kulkevat yhdessä, käytä yhteistä siirtymää.',
  home: 'Koti', workplace: 'Työpaikka', outbound: 'Meno', inbound: 'Paluu',
  minutes: 'Kesto (min)', cost: 'Hinta (€)', invalid: 'Työpäivän aloitusajan on oltava ennen päättymisaikaa.',
};
const en: typeof fi = {
  title: 'Working hours and separate transfers',
  enabled: 'Account for travellers’ working days',
  adult: 'Adult', working: 'Account for this adult’s working days',
  remote: 'Works remotely from home', paidLeave: 'Paid leave',
  chooseDates: 'Add the Finnish airport times to the comparison to see the working days.',
  noWorkdays: 'There are no working days on this trip.',
  start: 'Work starts', end: 'Work ends', daily: 'Lost earnings per unpaid working day (€)',
  split: 'Enter separate home transfers',
  findAddress: 'Find address', selectAddress: 'Select a result', noAddress: 'No matching address.',
  findRoute: 'Find HSL route', busy: 'Searching…', failed: 'Search failed.', noRoute: 'No suitable HSL route found.',
  child: 'Child', other: 'Other address', address: 'Address', auto: 'Home, or work if needed',
  commute: 'Travel time between work and the other address (min)',
  missing: 'Enter the selected address and transfer time for the whole-journey comparison.',
  help: 'Enter travel times between the addresses and terminal, and the price per traveller. Use a shared transfer when travelling together.',
  home: 'Home', workplace: 'Workplace', outbound: 'Outbound', inbound: 'Return',
  minutes: 'Duration (min)', cost: 'Price (€)', invalid: 'Work must start before it ends.',
};

export type FlightTraveller = {
  label: string;
  profile?: import('./workdays').WorkProfile;
  childAge: number | null;
  outbound: { place: Place; address?: AddressLocation }[];
  inbound: { place: Place; address?: AddressLocation }[];
};

export type WorkPair = FinnishPair & { work?: WorkImpact[]; returnPlace?: Place };

export function useWorkTransfers(
  language: keyof typeof languages, pairs: FinnishPair[], entry: string, exit: string, adults: number, childAges: string[], walkLimit: WalkLimit,
  outboundAddress: AddressLocation | null, inboundAddress: AddressLocation | null, profile: TravelProfile | null, homeConfirmed: boolean,
) {
  const words = languages[language];
  const partySize = adults + childAges.length;
  const [enabled, setEnabled] = useState(Boolean(profile));
  const [travellers, setTravellers] = useState<Record<number, TravellerSettings>>({});
  const defaults = (index: number): TravellerSettings => {
    const adult = profile?.adults[index];
    return { working: adult !== undefined || index === 0, start: adult ? profile!.workStart : '07:45',
      end: adult ? profile!.workEnd : '17:00', dayPrice: adult?.dayPrice.toString() ?? '',
      remote: adult?.remote ?? false, paidDates: new Set<string>() };
  };
  const activeTravellers = Array.from({ length: adults }, (_, index) => travellers[index] ?? defaults(index));
  function updateTraveller(index: number, update: (settings: TravellerSettings) => TravellerSettings) {
    setTravellers(previous => ({ ...previous, [index]: update(previous[index] ?? defaults(index)) }));
  }
  const [split, setSplit] = useState(false);
  const [geocodes, setGeocodes] = useState<Record<string, { query: string; matches: AddressLocation[]; chosen?: AddressLocation; busy?: boolean; failed?: boolean }>>({});
  const [routes, setRoutes] = useState<Record<string, { key: string; route?: Itinerary; busy?: boolean; failed?: boolean }>>({});
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(
    (profile?.adults ?? []).map((adult, index) => [`adult-${index}.outbound.work.address`, adult.workplace]),
  ));
  const valid = activeTravellers.every(({ working, start, end }) => !working || Boolean(start && end && start < end));
  const directions = ['outbound', 'inbound'] as const;
  const passengers = Array.from({ length: partySize }, (_, index) => ({
    index, remote: activeTravellers[index]?.remote ?? false, key: index < adults ? `adult-${index}` : `child-${index - adults}`, label: index < adults ? `${words.adult} ${index + 1}` : `${words.child} ${index - adults + 1}`,
    working: Boolean(enabled && activeTravellers[index]?.working),
  }));
  type Direction = typeof directions[number];
  type Mode = Place | 'auto';
  const read = (index: number, direction: Direction, field: string) => values[`${passengers[index]?.key ?? index}.${direction}.${field}`] ?? '';
  const mode = (index: number, direction: Direction): Mode => {
    const saved = read(index, direction, 'mode');
    if (saved === 'other') return 'other';
    if (passengers[index].working && !passengers[index].remote && (saved === 'work' || saved === 'auto')) return saved;
    return saved === '' && passengers[index].working ? 'auto' : 'home';
  };
  const sharedAllowed = passengers.every(({ index }) => directions.every(direction => ['home', 'auto'].includes(mode(index, direction))));
  const profiles = activeTravellers.flatMap(({ working, start, end, dayPrice, paidDates, remote }, index) =>
    enabled && working ? [{ start, end, dayPrice: nonNegative(dayPrice), paidDates, adult: index + 1, homeCommuteMinutes: remote ? 0 : undefined,
      otherOutboundMinutes: nonNegative(read(index, 'outbound', 'commute')),
      otherInboundMinutes: nonNegative(read(index, 'inbound', 'commute')) }] : []);
  const shared: WorkPair[] = !sharedAllowed ? [] : enabled && valid ? pairs.flatMap(pair => {
    const impacts = workImpacts(pair.outbound, pair.inbound, profiles);
    return impacts ? [{ ...pair, work: impacts }] : [];
  }) : pairs;
  const manual = split || !sharedAllowed || passengers.some(({ index }) => directions.some(direction => mode(index, direction) === 'auto'));
  const places = (index: number, direction: Direction): Place[] => {
    const chosen = mode(index, direction);
    return chosen === 'auto' ? ['home', 'work'] : [chosen];
  };
  const address = (index: number, direction: Direction, place: Place) =>
    read(index, place === 'work' ? 'outbound' : direction, `${place}.address`).trim();
  const addressKey = (index: number, direction: Direction, place: Place) =>
    `${passengers[index].key}.${place}.${place === 'work' ? 'outbound' : direction}`;
  function currentAddress(index: number, direction: Direction, place: Place): AddressLocation | undefined {
    if (place === 'home') return (direction === 'outbound' ? outboundAddress : inboundAddress) ?? undefined;
    const saved = geocodes[addressKey(index, direction, place)];
    return saved?.query === address(index, direction, place) ? saved.chosen : undefined;
  }
  async function lookupAddress(index: number, direction: Direction, place: Place) {
    const key = addressKey(index, direction, place);
    const query = address(index, direction, place);
    setGeocodes(previous => ({ ...previous, [key]: { query, matches: [], busy: true } }));
    try {
      const response = await fetch('/api/hsl/addresses', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: query, nationwide: true, language: language === 'fi' ? 'fi' : 'en' }) });
      if (!response.ok) throw new Error('address search');
      const { matches } = await response.json() as { matches: AddressLocation[] };
      setGeocodes(previous => previous[key]?.query === query ? { ...previous, [key]: { query, matches, chosen: matches.length === 1 ? matches[0] : undefined } } : previous);
    } catch {
      setGeocodes(previous => previous[key]?.query === query ? { ...previous, [key]: { query, matches: [], failed: true } } : previous);
    }
  }
  function requestFor(index: number, direction: Direction, place: Place) {
    const outbound = direction === 'outbound';
    const [date, time] = (outbound ? entry : exit).split('T');
    const childAge = index < adults ? null : childAges[index - adults];
    if (!date || !time || childAge === '' || (place === 'home' && !homeConfirmed)) return null;
    const resolved = currentAddress(index, direction, place);
    if (place !== 'home' && !resolved) return null;
    const body: Search = { date, time, direction: outbound ? 'to_airport' : 'from_airport', walkLimit, address: resolved,
      adults: childAge === null ? 1 : 0, childAges: childAge === null ? [] : [Number(childAge)] };
    return body;
  }
  const routeSlot = (index: number, direction: Direction, place: Place) => `${passengers[index].key}.${direction}.${place}`;
  function currentRoute(index: number, direction: Direction, place: Place) {
    const slot = routeSlot(index, direction, place);
    const route = routes[slot];
    return route?.key === JSON.stringify(requestFor(index, direction, place)) ? route : undefined;
  }
  async function lookupRoute(index: number, direction: Direction, place: Place, body: Search) {
    const slot = routeSlot(index, direction, place);
    const key = JSON.stringify(body);
    setRoutes(previous => ({ ...previous, [slot]: { key, busy: true } }));
    const accept = (data: { route?: Itinerary; failed?: boolean }) =>
      setRoutes(previous => previous[slot]?.key === key ? { ...previous, [slot]: { key, ...data } } : previous);
    try {
      const response = await fetch('/api/hsl/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: key });
      if (!response.ok) throw new Error('route search');
      const { itineraries } = await response.json() as HslResult;
      const byArrival = (a: Itinerary, b: Itinerary) => Date.parse(a.arrival) - Date.parse(b.arrival);
      accept({ route: direction === 'outbound' ? itineraries[0] : itineraries.sort(byArrival)[0] });
    } catch {
      accept({ failed: true });
    }
  }
  function addressLookup(index: number, direction: Direction, place: Place) {
    const key = addressKey(index, direction, place);
    const result = geocodes[key]?.query === address(index, direction, place) ? geocodes[key] : undefined;
    return <div>
      <button type="button" disabled={result?.busy || address(index, direction, place).length < 3}
        onClick={() => void lookupAddress(index, direction, place)}>{words.findAddress}</button>
      {result?.busy && <p role="status">{words.busy}</p>}
      {result?.failed && <p role="status">{words.failed}</p>}
      {result && !result.busy && !result.failed && result.matches.length === 0 && <p role="status">{words.noAddress}</p>}
      {result && result.matches.length > 0 && <select aria-label={words.selectAddress}
        value={result.chosen ? String(result.matches.indexOf(result.chosen)) : ''}
        onChange={event => {
          const chosen = event.target.value === '' ? undefined : result.matches[Number(event.target.value)];
          setGeocodes(previous => ({ ...previous, [key]: { ...result, chosen } }));
        }}>
        <option value="">{words.selectAddress}</option>
        {result.matches.map((match, index) => <option key={index} value={index}>{match.label}</option>)}
      </select>}
    </div>;
  }
  const routed = manual && valid ? separateTransfers(passengers.map(({ index, label }) => {
    const options = (direction: Direction) => places(index, direction).flatMap(place => {
      const field = (name: string) => nonNegative(read(index, direction, `${place}.${name}`));
      const out = direction === 'outbound';
      const location = address(index, direction, place);
      if ((place === 'home' && !homeConfirmed) || (place !== 'home' && !location)) return [];
      const name = `${label} · ${currentAddress(index, direction, place)?.label || location || (place === 'work' ? words.workplace : words[place])}`;
      const route = currentRoute(index, direction, place)?.route;
      if (route && !read(index, direction, `${place}.minutes`).trim()) {
        return [{ place, leg: { label: `${name} (HSL)`, departure: route.departure, arrival: route.arrival,
          cost: read(index, direction, `${place}.cost`).trim() ? field('cost') : route.fare.amountEur, itinerary: route } }];
      }
      return manualTransfer(place, name, field('cost'), out ? entry : exit, field('minutes'), out);
    });
    return { profiles: profiles.filter(profile => profile.adult === index + 1), outbound: options('outbound'), inbound: options('inbound') };
  })) : [];
  const input = (index: number, direction: Direction, field: string) => ({
    value: read(index, direction, field),
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      const value = event.target.value;
      setValues(previous => ({ ...previous, [`${passengers[index].key}.${direction}.${field}`]: value }));
    },
  });
  const dates = enabled && profiles.length ? paidLeaveDates(entry, exit, [...shared, ...routed]) : [];
  const weekdayFormat = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  const settings = <details className="transfer-settings">
    <summary>{words.title}</summary>
    <label className="work-checkbox"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> {words.enabled}</label>
    {enabled && <>
      {activeTravellers.map((traveller, index) => <fieldset key={index} className="transfer-quote">
        <legend>{words.adult} {index + 1}</legend>
        <label className="work-checkbox"><input type="checkbox" checked={traveller.working}
          onChange={event => {
            const working = event.target.checked;
            updateTraveller(index, settings => ({ ...settings, working }));
          }} /> {words.working}</label>
        {traveller.working && <>
          <label className="work-checkbox"><input type="checkbox" checked={traveller.remote}
            onChange={event => {
              const remote = event.target.checked;
              updateTraveller(index, settings => ({ ...settings, remote }));
            }} /> {words.remote}</label>
          <div className="fields">
            {(['start', 'end', 'dayPrice'] as const).map(field => <label key={field}>{words[field === 'dayPrice' ? 'daily' : field]}
              <input type={field === 'dayPrice' ? 'text' : 'time'} inputMode={field === 'dayPrice' ? 'decimal' : undefined}
                value={traveller[field]} onChange={event => {
                  const value = event.target.value;
                  updateTraveller(index, settings => ({ ...settings, [field]: value }));
                }} />
            </label>)}
          </div>
          <fieldset>
            <legend>{words.paidLeave}</legend>
            {dates.length === 0 && <p className="note">{entry && exit ? words.noWorkdays : words.chooseDates}</p>}
            <div className="work-dates">{dates.map(date => <label className="work-checkbox" key={date}><input type="checkbox" checked={traveller.paidDates.has(date)}
              onChange={event => {
                const checked = event.target.checked;
                updateTraveller(index, settings => {
                  const paidDates = new Set(settings.paidDates);
                  if (checked) paidDates.add(date);
                  else paidDates.delete(date);
                  return { ...settings, paidDates };
                });
              }} /> {weekdayFormat.format(new Date(date))}</label>)}</div>
          </fieldset>
        </>}
      </fieldset>)}
      {!valid && <p role="alert">{words.invalid}</p>}
    </>}
    <label className="work-checkbox"><input type="checkbox" checked={split} onChange={event => setSplit(event.target.checked)} /> {words.split}</label>
    {manual && <p className="note">{words.help}</p>}
    {passengers.map(({ index, key, label, working, remote }) => <fieldset key={key} className="transfer-quote">
      <legend>{label} · {words.outbound} / {words.inbound}</legend>
      {working && !remote && directions.some(direction => places(index, direction).includes('work')) &&
        <><label>{words.workplace} · {words.address}<input {...input(index, 'outbound', 'work.address')} /></label>
          {addressLookup(index, 'outbound', 'work')}</>}
      {directions.map(direction => <fieldset key={direction}>
        <legend>{words[direction]}</legend>
        <label><select aria-label={`${label} · ${words[direction]}`} {...input(index, direction, 'mode')} value={mode(index, direction)}>
          <option value="home">{words.home}</option>
          {working && !remote && <><option value="auto">{words.auto}</option><option value="work">{words.workplace}</option></>}
          <option value="other">{words.other}</option>
        </select></label>
        {manual && places(index, direction).map(place => {
          const request = requestFor(index, direction, place);
          const result = currentRoute(index, direction, place);
          return <fieldset key={place} className="fields">
          <legend>{words[place === 'work' ? 'workplace' : place]}</legend>
          {place === 'other' && <><label>{words.address}<input {...input(index, direction, 'other.address')} /></label>
            {addressLookup(index, direction, place)}</>}
          {place === 'other' && working && <label>{words.commute}<input inputMode="numeric" {...input(index, direction, 'commute')} /></label>}
          <label>{words.minutes}<input inputMode="numeric" {...input(index, direction, `${place}.minutes`)} /></label>
          <label>{words.cost}<input inputMode="decimal" {...input(index, direction, `${place}.cost`)} /></label>
          <button type="button" disabled={!request || result?.busy}
            onClick={() => request && void lookupRoute(index, direction, place, request)}>{words.findRoute}</button>
          {result && <p role="status">{result.busy ? words.busy : result.failed ? words.failed : result.route
            ? `HSL · ${result.route.durationMinutes} min` : words.noRoute}</p>}
        </fieldset>;
        })}
      </fieldset>)}
    </fieldset>)}
    {!sharedAllowed && routed.length === 0 && <p role="status">{words.missing}</p>}
  </details>;
  const flightTravellers: FlightTraveller[] = passengers.map(({ index, label }) => {
    const choices = (direction: Direction) => places(index, direction).flatMap(place => {
      const resolved = currentAddress(index, direction, place);
      return place === 'home' || resolved ? [{ place, address: resolved }] : [];
    });
    return { label, profile: profiles.find(profile => profile.adult === index + 1),
      childAge: index < adults ? null : Number(childAges[index - adults]),
      outbound: choices('outbound'), inbound: choices('inbound') };
  });
  return { flightTravellers, flightSearchAllowed: valid, pairs: [...shared, ...routed], settings, includeWork: enabled, profiles, sharedSearchAllowed: sharedAllowed && (!enabled || valid) };
}

type TravellerSettings = { remote: boolean; working: boolean; start: string; end: string; dayPrice: string; paidDates: ReadonlySet<string> };
const languages = { fi, 'en-GB': en };
