import { deadlineStatus, type journeyDeadlines } from './journey-deadlines';
import type { WorkPair } from './work-transfer-settings';
import { Temporal } from '@js-temporal/polyfill';
import { useState } from 'react';
import { checkJourney, doorToDoorMinutes, journeyCost, partyTimeValuePerHour, rankJourneys, type JourneyTimes } from './journey';
import type { Itinerary, WalkLimit } from './model';
import { ukFare, ukFareInEur } from './gbp';
import { nonNegative } from './transfer-cost';
import { isUkTransitAirport, ukTransitAirports, travelinePlanner, travelineTime, type UkRoute, type UkRouteResult } from './uk-transfer';
import { ukRouteId, UkRouteSearch } from './uk-route-search';

const fi = {
  deadline: 'Takarajat', met: 'Täyttyvät', unchecked: 'Tarkistamatta',
  destination_late: 'Kohteessa liian myöhään', return_late: 'Takaisin liian myöhään', wrong_place: 'Väärä paluupaikka',
  title: 'Britannian juna, bussi ja taksi', help: 'Voit täydentää reittiä ja hintoja käsin. Syötä taksitarjoukset tähän. Ajat ovat Britannian aikaa.',
  source: 'Lentoaseman ja Burntwoodin kirjaston yhteydet',
  distance: 'T2:n ja aseman väli on AccessAblen mukaan 407 m. Kävelymatka junalaiturille jää erikseen tarkistettavaksi.',
  accessGuide: 'Aseman esteettömyysopas',
  walk: 'Terminaalin ja juna-aseman kävelyvaraus (min)',
  walkNote: 'Hakuajat sisältävät terminaalikävelyn. Sovellus lisää varauksen aseman ja terminaalin välille, kun valitset reitin laskelmaan.',
  planner: 'Avaa Travelinen reittihaku', outStartTime: 'Lähtö lentoaseman hakupisteestä aikaisintaan', backArrivalTime: 'Perillä lentoaseman hakupisteessä viimeistään',
  outStart: 'Taksi lähtee lentoasemalta', outEnd: 'Taksi saapuu kohdeosoitteeseen', outCost: 'Menon taksitarjous (€ tai £)',
  backStart: 'Taksi lähtee kohdeosoitteesta', backEnd: 'Taksi saapuu lentoasemalle', backCost: 'Paluun taksitarjous (€ tai £)',
  fareNote: 'Syötä hinta koko seurueelle ja huomioi mahdollinen lastenistuin, matkatavarat ja lentoasemamaksut.',
  transit: 'Juna tai bussi', taxi: 'Taksi', outbound: 'Meno', inbound: 'Paluu',
  margin: 'Lentoasemamarginaalit', meets: 'Riittävät annetuilla rajoilla', short: 'Marginaali liian lyhyt', order: 'Tarkista aikajärjestys',
  comparison: 'Koko matkan vaihtoehdot', cheapest: 'Halvin', fastest: 'Nopein', balance: 'Paras hinta–aikayhdistelmä',
  value: 'Ajan arvo (30 €/h seurueelta)', changes: 'Maayhteyksien vaihdot', walkTotal: 'Kävelyä yhteensä', longest: 'Pisin kävely', wait: 'Pisin tunnettu vaihtoväli (HSL tai lentoasema)',
  criteria: 'Vertailu koskee valittuja lentoja, Suomen HSL-, taksi- ja autovaihtoehtoja sekä Britannian juna-, bussi- ja taksivaihtoehtoja. Hinta-arviot voivat muuttua. Puuttuvat tiedot näkyvät avoimina.',
  adult: 'Aikuinen', paid: 'Matkakulut', lost: 'Ansionmenetys', unpaid: 'Palkattomat työpäivät',
  more: 'Kaikki yhdistelmät', manual: 'Käsin syötetty',
  unknown: 'Avoin', ukTotal: 'Britannian siirtymät', all: 'Koko matkan hinta', time: 'Kesto ovelta ovelle',
};
const en: typeof fi = {
  deadline: 'Deadlines', met: 'Met', unchecked: 'Unchecked',
  destination_late: 'Late at the destination', return_late: 'Back too late', wrong_place: 'Wrong return destination',
  title: 'UK rail, bus and taxi', help: 'You can fill in routes and fares manually. Enter taxi quotes here. Use UK local time.',
  source: 'Airport connections to Burntwood Library',
  distance: 'AccessAble measures 407 m from T2 to the station. Check the additional walk to the platform.',
  accessGuide: 'Station accessibility guide',
  walk: 'Allow for the walk between terminal and railway station (min)',
  walkNote: 'The search times include the walking allowance. It is included in the terminal times when you use a route in the comparison.',
  planner: 'Open the Traveline journey planner', outStartTime: 'Earliest departure from the airport routing point', backArrivalTime: 'Latest arrival at the airport routing point',
  outStart: 'Taxi leaves the airport', outEnd: 'Taxi reaches the destination address', outCost: 'Outbound taxi quote (€ or £)',
  backStart: 'Taxi leaves the destination address', backEnd: 'Taxi arrives at the airport', backCost: 'Return taxi quote (€ or £)',
  fareNote: 'Enter prices for your whole party and include any child seat, luggage or airport charges.',
  transit: 'Rail or bus', taxi: 'Taxi', outbound: 'Outbound', inbound: 'Return',
  margin: 'Airport buffers', meets: 'Meet your limits', short: 'Buffer too short', order: 'Check the order of events',
  comparison: 'Whole-journey options', cheapest: 'Cheapest', fastest: 'Fastest', balance: 'Best price–time trade-off',
  value: 'Value of time (€30/hour for the party)', changes: 'Ground transfer changes', walkTotal: 'Total walking', longest: 'Longest walk', wait: 'Longest known HSL or airport connection gap',
  criteria: 'The comparison uses the selected flights, Finnish rail, bus, taxi and own-car options and UK rail, bus and taxi options. Prices may change. Missing figures are shown as unknown.',
  adult: 'Adult', paid: 'Travel expenses', lost: 'Lost earnings', unpaid: 'Unpaid working days',
  more: 'All combinations', manual: 'Entered manually',
  unknown: 'Unknown', ukTotal: 'UK transfers', all: 'Whole-journey price', time: 'Door-to-door time',
};
const taxiKeys = ['outStart', 'outEnd', 'outCost', 'backStart', 'backEnd', 'backCost'] as const;

type Props = {
  deadlines: ReturnType<typeof journeyDeadlines>;
  walkLimit: WalkLimit; finnishPairs: WorkPair[]; includeWork: boolean;
  selectedUk: Partial<Record<'outbound' | 'return', UkRoute>>;
  language: 'fi' | 'en-GB'; airport: string | null; returnAirport: string | null; times: JourneyTimes;
  before: number | null; after: number | null; flights: number | null; extras: number | null;
  onSelectRoute: (direction: 'outbound' | 'return', route: UkRoute) => void;
  ukOut: ReturnType<typeof ukFare>; ukBack: ReturnType<typeof ukFare>; gbpRate: number | null;
};

export function UkTransferComparison({ deadlines, walkLimit, finnishPairs, includeWork, selectedUk, language, airport, returnAirport, times, before, after, flights, extras, ukOut, ukBack, gbpRate, onSelectRoute }: Props) {
  const words = language === 'fi' ? fi : en;
  const [walk, setWalk] = useState('');
  const [taxi, setTaxi] = useState({ outStart: '', outEnd: '', outCost: '', backStart: '', backEnd: '', backCost: '' });
  const walkMinutes = nonNegative(walk);
  const outboundTransit = isUkTransitAirport(airport) ? airport : null;
  const inboundTransit = isUkTransitAirport(returnAirport) ? returnAirport : null;
  const firstAirport = outboundTransit ?? inboundTransit;
  const lastAirport = inboundTransit ?? outboundTransit;
  const outTime = outboundTransit ? travelineTime('outbound', times.ukLanding, after, outboundTransit === 'MAN' ? walkMinutes : 0) : null;
  const backTime = inboundTransit ? travelineTime('return', times.returnFlight, before, inboundTransit === 'MAN' ? walkMinutes : 0) : null;
  const query = JSON.stringify([airport, returnAirport, outTime, backTime, walkMinutes, walkLimit]);
  const [found, setFound] = useState<{ query: string; results: UkRouteResult }>();
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const current = found?.query === query ? found.results : undefined;
  type Candidate = { label: string; start: string; end: string; price: ReturnType<typeof ukFare>; route?: UkRoute; taxi?: boolean };
  const ukOptions = (direction: 'outbound' | 'return', entered: Candidate, taxiOption: Candidate) => {
    const selected = selectedUk[direction];
    const routes = (current?.[direction] ?? []).filter(({ route }) => route.walking === 'within_reported_limit');
    const fetched = routes.map(({ route }, index) => {
      const id = ukRouteId(direction, route);
      const compatible = selected && ukRouteId(direction, selected) === id;
      const quote = ukFare(quotes[id] ?? '');
      return { label: `${words.transit} ${index + 1}`, start: route.departure, end: route.arrival,
        price: quote.amount === null && compatible ? entered.price : quote, route };
    });
    const choices: Candidate[] = [...fetched, taxiOption];
    if ((!selected || selected.longestWalk <= walkLimit) &&
        !fetched.some(route => route.start === entered.start && route.end === entered.end && selected &&
          ukRouteId(direction, route.route) === ukRouteId(direction, selected))) {
      choices.push({ ...entered, route: selected });
    }
    return choices;
  };
  const outs = ukOptions('outbound', { label: words.manual, start: times.ukTransferDeparture, end: times.destinationArrival, price: ukOut },
    { label: words.taxi, start: taxi.outStart, end: taxi.outEnd, price: ukFare(taxi.outCost), taxi: true });
  const backs = ukOptions('return', { label: words.manual, start: times.destinationDeparture, end: times.ukTransferArrival, price: ukBack },
    { label: words.taxi, start: taxi.backStart, end: taxi.backEnd, price: ukFare(taxi.backCost), taxi: true });
  const airportTime = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO('Europe/Helsinki').toPlainDateTime().toString();
  const sumKnown = (values: (number | null | undefined)[]) => values.every(value => value != null)
    ? values.reduce<number>((sum, value) => sum + value!, 0) : null;
  const hslEffort = (route: Itinerary | null) => {
    let continuous = 0;
    let longest = 0;
    let wait = 0;
    route?.legs.forEach((leg, index) => {
      continuous = leg.mode === 'WALK' ? continuous + (leg.distanceMetres ?? 0) : 0;
      longest = Math.max(longest, continuous);
      if (index > 0) wait = Math.max(wait, (Date.parse(leg.departure) - Date.parse(route.legs[index - 1].arrival)) / 60_000);
    });
    return { longest, wait };
  };
  const [showAll, setShowAll] = useState(false);
  const showDeadlines = !deadlines || deadlines.destinationBy !== null || deadlines.returnBy !== null;
  const groundPairs = finnishPairs.length ? finnishPairs : [null];
  const rows = groundPairs.flatMap((finland, index) => outs.flatMap((out, c) => backs.map((back, d) => {
    const hslOut = finland?.outbound.itinerary ?? null;
    const hslBack = finland?.inbound.itinerary ?? null;
    const check = checkJourney({ ...times, airportArrival: finland ? airportTime(finland.outbound.arrival) : times.airportArrival,
      airportDeparture: finland ? airportTime(finland.inbound.departure) : times.airportDeparture,
      ukTransferDeparture: out.start, destinationArrival: out.end,
      destinationDeparture: back.start, ukTransferArrival: back.end,
    }, before, after);
    const outEur = ukFareInEur(out.price, gbpRate);
    const backEur = ukFareInEur(back.price, gbpRate);
    const uk = journeyCost([outEur, backEur]);
    const original = [out.price, back.price];
    const hasPounds = original.some(fare => fare.currency === 'GBP' && fare.amount !== null);
    const paid = journeyCost([flights, extras, finland?.cost ?? null, outEur, backEur]).total;
    const lost = !includeWork || finland?.work?.length === 0 ? 0 : finland?.work
      ? journeyCost(finland.work.map(impact => impact.lostIncome)).total : null;
    const unpaid = finland?.work?.filter(impact => impact.unpaidDates.length > 0)
      .map(impact => `${words.adult} ${impact.adult} · ${impact.unpaidDates.join(', ')}`) ?? [];
    const whole = journeyCost([paid, lost]).total;
    const outMinutes = check.status === 'valid' ? doorToDoorMinutes(finland?.outbound ?? null, check.destinationArrival, 'outbound') : null;
    const backMinutes = check.status === 'valid' ? doorToDoorMinutes(finland?.inbound ?? null, check.destinationDeparture, 'return') : null;
    const deadline = deadlineStatus(deadlines, check.destinationArrival ?? null,
      finland ? Date.parse(finland.inbound.arrival) : null, finland ? finland.returnPlace ?? 'home' : null);
    const effortOut = hslEffort(hslOut);
    const effortBack = hslEffort(hslBack);
    const changes = sumKnown([finland ? hslOut?.changes ?? 0 : null, finland ? hslBack?.changes ?? 0 : null, out.taxi ? 0 : out.route?.changes, back.taxi ? 0 : back.route?.changes]);
    const totalWalk = sumKnown([hslOut?.walkingMetres, hslBack?.walkingMetres, out.route?.totalWalk, back.route?.totalWalk]);
    return {
      id: `${index}-${c}-${d}`,
      out: finland ? `${finland.outbound.label} + ${out.label}` : out.label,
      back: finland ? `${finland.inbound.label} + ${back.label}` : back.label,
      uk: uk.total, paid, lost, unpaid, whole, original: hasPounds ? original : [],
      status: check.status === 'valid' ? words.meets : check.status === 'short_buffer' ? words.short :
        check.status.startsWith('invalid') ? words.order : words.unknown,
      deadline, outMinutes, backMinutes, minutes: deadline === 'met' ? sumKnown([outMinutes, backMinutes]) : null, changes, totalWalk,
      longestWalk: totalWalk === null ? null : Math.max(effortOut.longest, effortBack.longest, out.route!.longestWalk, back.route!.longestWalk),
      wait: check.buffers ? Math.ceil(Math.max(effortOut.wait, effortBack.wait, ...check.buffers)) : null,
    };
  })));
  const ranked = rankJourneys(rows);
  const euro = new Intl.NumberFormat(language, { style:'currency', currency:'EUR' });
  const money = (value: number | null) => value === null ? words.unknown : euro.format(value);
  const originalPrice = (fare: ReturnType<typeof ukFare>) => fare.amount === null ? words.unknown :
    new Intl.NumberFormat(language, { style:'currency', currency:fare.currency }).format(fare.amount);
  const metres = (value: number | null) => value === null ? words.unknown : `${Math.ceil(value)} m`;
  const duration = (value: number | null) => value === null ? words.unknown : `${Math.floor(value / 60)} h ${value % 60} min`;

  return <details className="transfer-settings">
    <summary>{words.title}</summary>
    {firstAirport && lastAirport && <fieldset className="transfer-quote">
      <legend>{words.source}</legend>
      {(outboundTransit === 'MAN' || inboundTransit === 'MAN') && <>
      <label>{words.walk}<input inputMode="numeric" value={walk} onChange={event => setWalk(event.target.value)} /></label>
      <p className="note">{words.walkNote} {words.distance} <a
        href="https://www.accessable.co.uk/manchester-airport/access-guides/manchester-airport-station"
        target="_blank" rel="noreferrer">{words.accessGuide}</a></p></>}
      <p className="note">{outboundTransit && `${words.outbound} · ${ukTransitAirports[outboundTransit].label}`}{outboundTransit && inboundTransit && ' / '}
        {inboundTransit && `${words.inbound} · ${ukTransitAirports[inboundTransit].label}`}</p>
      {(outTime || backTime) && <ul>
        {outTime && <li>{words.outStartTime} · {outTime.replace('T', ' ')}</li>}
        {backTime && <li>{words.backArrivalTime} · {backTime.replace('T', ' ')}</li>}
      </ul>}
      <UkRouteSearch key={query} airport={firstAirport} returnAirport={lastAirport} walkLimit={walkLimit} language={language} outbound={outTime} returning={backTime} walk={walkMinutes}
        onResults={results => setFound(results ? { query, results } : undefined)} quotes={quotes}
        onQuote={(id, value) => setQuotes(previous => ({ ...previous, [id]: value }))} onSelect={onSelectRoute} />
      <p><a href={travelinePlanner} target="_blank" rel="noreferrer">{words.planner}</a></p>
    </fieldset>}
    <p className="note">{words.help} {words.fareNote}</p>
    <div className="fields journey-times">
      {taxiKeys.map(key => <label key={key}>{words[key]}<input
        type={key.endsWith('Cost') ? 'text' : 'datetime-local'}
        placeholder={key.endsWith('Cost') ? '£169' : undefined}
        value={taxi[key]} onChange={event => {
          const value = event.target.value;
          setTaxi(previous => ({ ...previous, [key]: value }));
        }} /></label>)}
    </div>
    <h3>{words.comparison}</h3>
    <p className="note">{words.criteria}</p>
    <dl>{(['cheapest', 'fastest', 'balance'] as const).map(kind => {
      const row = ranked[kind];
      return <div key={kind} className="route"><dt><strong>{words[kind]}</strong></dt>
        <dd>{row ? <>{row.out} / {row.back} · {money(row.whole)} · {duration(row.minutes)}<br />
          {includeWork && <>{words.paid} · {money(row.paid)} / {words.lost} · {money(row.lost)}
            {row.unpaid.length > 0 && <> · {words.unpaid} {row.unpaid.join(' / ')}</>}<br /></>}
          {words.value} · {money(row.minutes === null ? null : row.minutes * partyTimeValuePerHour / 60)}<br />
          {words.changes} · {row.changes ?? words.unknown} / {words.walkTotal} · {metres(row.totalWalk)} / {words.longest} · {metres(row.longestWalk)}<br />
          {words.wait} · {duration(row.wait)}</> : words.unknown}</dd>
      </div>;
    })}</dl>
    <details className="transfer-settings" onToggle={event => setShowAll(event.currentTarget.open)}><summary>{words.more} ({rows.length})</summary>
    <div className="transfer-table"><table>
      <thead><tr>{[words.outbound, words.inbound, words.ukTotal, words.all, ...(showDeadlines ? [words.deadline] : []), ...(includeWork ? [words.paid, words.lost, words.unpaid] : []), words.margin, words.time, words.changes, words.walkTotal, words.longest, words.wait].map(text => <th key={text} scope="col">{text}</th>)}</tr></thead>
      <tbody>{showAll && ranked.rows.map(row => <tr key={row.id}>
        <th scope="row">{row.out}</th><td>{row.back}</td><td>{money(row.uk)}{row.original.length > 0 && <small className="note original-price">{row.original.map(originalPrice).join(' / ')}</small>}</td><td>{money(row.whole)}</td>
        {showDeadlines && <td>{words[row.deadline]}</td>}
        {includeWork && <><td>{money(row.paid)}</td><td>{money(row.lost)}</td><td>{row.unpaid.join(' / ') || (row.lost === 0 ? '0' : words.unknown)}</td></>}
        <td>{row.status}</td><td>{duration(row.outMinutes)} / {duration(row.backMinutes)}</td><td>{row.changes ?? words.unknown}</td>
        <td>{metres(row.totalWalk)}</td><td>{metres(row.longestWalk)}</td><td>{duration(row.wait)}</td>
      </tr>)}</tbody>
    </table></div></details>
  </details>;
}
