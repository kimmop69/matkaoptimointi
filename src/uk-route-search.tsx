import { TransitousAttribution } from './transitous-attribution';
import { useEffect, useRef, useState } from 'react';
import type { ApiError, WalkLimit } from './model';
import type { UkRoute, UkRouteResult, UkTransitAirport } from './uk-transfer';

const fi = {
  search: 'Hae junat ja bussit', loading: 'Haetaan yhteyksiä…', outbound: 'Meno', return: 'Paluu',
  setup: 'Anna lentoajat, lentoasemamarginaalit ja terminaalikävelyn varaus.',
  unavailable: 'TravelTime-haku odottaa palvelimen tunnuksia.',
  upstream_rate_limit: 'TravelTimen käyttöraja tuli vastaan. Yritä myöhemmin.',
  invalid_search: 'Tarkista hakuajat ja terminaalikävelyn varaus (0–180 min).',
  upstream_error: 'TravelTime-haku epäonnistui.',
  transitous_unavailable: 'Yhteys Transitousin aikatauluihin epäonnistui.',
  incomplete: 'Osa liityntätiedoista jäi saamatta.',
  traveltime_timetable_unavailable: 'TravelTimella ei ole joukkoliikenteen aikatauluja valitulle ajalle.',
  traveltime_auth: 'TravelTime hylkäsi tunnukset tai sovelluksen käyttöoikeuden.',
  traveltime_connection: 'Worker ei saanut yhteyttä TravelTimeen.',
  traveltime_response: 'Sovellus ei pystynyt käsittelemään TravelTimen vastausta.',
  empty: 'Yhteyttä ei löytynyt annetulla ajalla.',
  noSuitable: 'Kaikki löytyneet reitit ylittävät kävelyrajan.',
  walkUnverified: 'Kävelyrajan täyttymistä ei voitu varmistaa. Osalta vaihdoista puuttuu kävelymatka.',
  over_limit: 'Reitti ylittää valitun kävelyrajan.',
  quote: 'Koko seurueen hinta (€ tai £)',
  effort: 'Vaihtoja', totalWalk: 'Kävelyä yhteensä',
  unknown: 'Kävelymatkan pituus jäi osittain avoimeksi.',
  within_reported_limit: 'Pisin ilmoitettu kävely terminaalikävely mukaan lukien',
  fare: 'Koko seurueen hinta on avoin.',
  fareData: 'Palvelun kertalippuarvio',
  apply: 'Käytä reittiä laskelmassa', applied: 'Reitin ajat siirretty laskelmaan.',
};
const en: typeof fi = {
  search: 'Find trains and buses', loading: 'Finding connections…', outbound: 'Outbound', return: 'Return',
  setup: 'Enter the flight times, airport buffers and allowance for walking to or from the terminal.',
  unavailable: 'TravelTime search is waiting for server credentials.',
  upstream_rate_limit: 'TravelTime’s rate limit was reached. Try again later.',
  invalid_search: 'Check the search times and terminal walking allowance (0–180 min).',
  upstream_error: 'TravelTime search failed.',
  transitous_unavailable: 'Could not retrieve timetables from Transitous.',
  incomplete: 'Some transfer data was unavailable.',
  traveltime_timetable_unavailable: 'TravelTime has no public transport timetable data for the requested time.',
  traveltime_auth: 'TravelTime rejected the credentials or application permissions.',
  traveltime_connection: 'The Worker could not connect to TravelTime.',
  traveltime_response: 'The app could not process the TravelTime response.',
  empty: 'No connection was found for the requested time.',
  noSuitable: 'All routes found exceed the walking limit.',
  walkUnverified: 'The walking limit could not be verified. Walking distances are missing for some transfers.',
  over_limit: 'This route exceeds the selected walking limit.',
  quote: 'Fare for the whole party (€ or £)',
  effort: 'Changes', totalWalk: 'Total walking',
  unknown: 'Some walking distances are unknown.',
  within_reported_limit: 'Longest reported walk including the terminal walk',
  fare: 'The fare for the whole party is unknown.',
  fareData: 'Provider’s single-fare estimate',
  apply: 'Use this route in the comparison', applied: 'Route times copied to the comparison.',
};

type SearchError = ApiError | 'transitous_unavailable' | 'traveltime_timetable_unavailable' | 'traveltime_auth' | 'traveltime_connection' | 'traveltime_response';
type Direction = 'outbound' | 'return';
type Props = {
  airport: UkTransitAirport; returnAirport: UkTransitAirport; walkLimit: WalkLimit;
  language: 'fi' | 'en-GB'; outbound: string | null; returning: string | null; walk: number | null;
  onResults: (results: UkRouteResult | undefined) => void;
  quotes: Record<string, string>;
  onQuote: (id: string, value: string) => void;
  onSelect: (direction: Direction, route: UkRoute) => void;
};

export function ukRouteId(direction: Direction, route: UkRoute) {
  return JSON.stringify([direction, route.stationDeparture, route.stationArrival, route.journeyParts, route.longestWalk]);
}

export function UkRouteSearch({ airport, returnAirport, walkLimit, language, outbound, returning, walk, onResults, quotes, onQuote, onSelect }: Props) {
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const words = language === 'fi' ? fi : en;
  const [pending, setPending] = useState(false);
  const [response, setResponse] = useState<{ search: string; data?: UkRouteResult; error?: SearchError; upstreamStatus?: number }>();
  const [selected, setSelected] = useState<Partial<Record<Direction, UkRoute>>>({});
  const search = JSON.stringify({ airport, returnAirport, outbound, return: returning, walk: walk ?? 0, walkLimit });
  const current = response?.search === search ? response : undefined;
  const ready = Boolean((outbound || returning) && (walk ?? 0) <= 180);
  const pounds = new Intl.NumberFormat(language, { style: 'currency', currency: 'GBP' });
  const time = new Intl.DateTimeFormat(language, { timeZone: 'Europe/London', dateStyle: 'short', timeStyle: 'short' });

  async function run() {
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setResponse(undefined);
    setSelected({});
    onResults(undefined);
    try {
      const result = await fetch('/api/uk/routes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: search, signal: controller.signal,
      });
      const body = await result.json();
      if (controller.signal.aborted) return;
      if (result.ok) onResults(body);
      setResponse(result.ok ? { search, data: body } : { search, error: body.error || 'upstream_error', upstreamStatus: body.upstreamStatus });
    } catch {
      setResponse({ search, error: 'upstream_error' });
    } finally {
      setPending(false);
    }
  }

  return <>
    <button className="transfer-run" type="button" disabled={!ready || pending} onClick={run}>{pending ? words.loading : words.search}</button>
    {!ready && <p className="note">{words.setup}</p>}
    {current?.error && <p className="error" role="status">{words[current.error] || words.upstream_error}{current.upstreamStatus && ` (HTTP ${current.upstreamStatus})`}</p>}
    {current?.data?.incomplete && <p role="status">{words.incomplete}</p>}
    {current?.data?.source === 'Transitous' && <TransitousAttribution />}
    {(['outbound', 'return'] as const).map(direction => {
      const result = current?.data?.[direction];
      if (!result) return null;
      return <div key={direction} className="transfer-quote">
        <h4>{words[direction]} · {current?.data?.source ?? 'TravelTime'}</h4>
        {result.length === 0 && <p role="status">{words.empty}</p>}
        {result.length > 0 && !result.some(({ route }) => route.walking === 'within_reported_limit') &&
          <p role="status" className="note">{result.some(({ route }) => route.walking === 'unknown') ? words.walkUnverified : words.noSuitable}</p>}
        {result.map(({ route, singleFareGbp }) => <article className="route" key={ukRouteId(direction, route)}>
          <p>{time.format(new Date(route.stationDeparture))} – {time.format(new Date(route.stationArrival))}</p>
          {route.journeyParts.length > 0 && <ul lang="en-GB">{route.journeyParts.map((part, index) => <li key={index}>{part}</li>)}</ul>}
          <p className={route.walking === 'over_limit' ? 'error' : 'note'}>
            {words[route.walking]} · {route.longestWalk} m
          </p>
          <p className="note">{words.effort} · {route.changes ?? '—'} / {words.totalWalk} · {route.totalWalk === null ? '—' : `${route.totalWalk} m`}</p>
          <p className="note">{singleFareGbp !== null && <>{words.fareData} · {pounds.format(singleFareGbp)}. </>}{words.fare}</p>
          {route.walking === 'within_reported_limit' && <label>{words.quote}<input value={quotes[ukRouteId(direction, route)] ?? ''}
            onChange={event => onQuote(ukRouteId(direction, route), event.target.value)} /></label>}
          {route.walking === 'within_reported_limit' && <button className="transfer-run" type="button" onClick={() => {
            onSelect(direction, route);
            setSelected(previous => ({ ...previous, [direction]: route }));
          }}>{words.apply}</button>}
          {selected[direction] === route && <p role="status" className="note">{words.applied}</p>}
        </article>)}
      </div>;
    })}
  </>;
}
