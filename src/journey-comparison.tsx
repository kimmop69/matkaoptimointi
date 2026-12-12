import { journeyDeadlines } from './journey-deadlines';
import type { ReactNode } from 'react';
import type { WorkPair } from './work-transfer-settings';
import { useState } from 'react';
import { checkJourney, doorToDoorMinutes, finnishAirportTimes, journeyCost, type JourneyTimes } from './journey';
import type { Itinerary, WalkLimit } from './model';
import { GbpSettings } from './gbp-settings';
import { ukFare, ukFareInEur } from './gbp';
import type { UkRoute } from './uk-transfer';
import { UkTransferComparison } from './uk-transfer-comparison';
import { FlightSearch } from './flight-search';
import { ukAirports, type RoutedFlightOffer } from './flight-model';
import { nonNegative } from './transfer-cost';

const timeKeys = [
  'outboundFlight', 'ukLanding', 'ukTransferDeparture', 'destinationArrival',
  'destinationDeparture', 'ukTransferArrival', 'returnFlight', 'finlandLanding',
] as const satisfies readonly (keyof JourneyTimes)[];
const costKeys = ['flights', 'extras', 'ukOut', 'ukBack'] as const;
const fi = {
  deadlineTitle: 'Milloin pitää olla perillä?',
  destinationBy: 'Kohteessa viimeistään (Britannian aikaa)',
  returnBy: 'Takaisin viimeistään (Suomen aikaa)',
  deadlineError: 'Tarkista takarajojen kellonajat ja järjestys.',
  title: 'Koko matka ovelta ovelle',
  hint: 'Yhdistä yläpuolella haetut Suomen siirtymät lentojen ja Britannian yhteyksien tietoihin. Käytä kunkin maan paikallisaikaa.',
  times: ['Lento lähtee Suomesta', 'Lento saapuu Britanniaan', 'Yhteys lähtee Britannian lentoasemalta', 'Perillä kohdeosoitteessa',
    'Lähtö kohdeosoitteesta', 'Perillä Britannian lentoasemalla', 'Lento lähtee Britanniasta', 'Lento saapuu Suomeen'],
  costs: ['Lentotarjous (€)', 'Laukut, istumapaikat ja muut pakolliset lisäkulut (€)',
    'Britannian menoyhteys (€ tai £)', 'Britannian paluuyhteys (€ tai £)'],
  costHint: 'Anna hinnat koko seurueelle. Syötä 0 vain, jos erä sisältyy toiseen hintaan tai on maksuton.',
  before: 'Varaa ennen lennon lähtöä (min)', after: 'Varaa lennon saapumisen jälkeen (min)',
  buffers: ['Ennen lentoa Suomessa', 'Saapumisen jälkeen Britanniassa', 'Ennen lentoa Britanniassa', 'Saapumisen jälkeen Suomessa'],
  manualAirport: 'Britannian lentoasema', chooseAirport: 'Valitse lentoasema',
  flightFields: 'Lennot ja Britannian siirtymät', costFields: 'Koko seurueen hinnat',
  incomplete: 'Täytä kaikki ajat. Suomen lentoasema-ajat tulevat yllä olevasta vertailusta.',
  invalid_time: 'Tarkista paikallisajat. Kellonsiirron vuoksi kellonaika voi puuttua tai esiintyä kahdesti.',
  fillAirport: 'Siirrä Suomen lentoasema-ajat vertailuun', airportFilled: 'Ajat on siirretty. Käynnistä haku yläpuolelta.',
  invalid_order: 'Tarkista tapahtumien järjestys ja päivämäärät.',
  short_buffer: 'Vähintään yksi lentoasemamarginaali alittaa antamasi rajan.',
  missing_limits: 'Anna tarvittavat marginaalit ennen lentoa ja lennon jälkeen. Valitse ne matkatavaroiden ja terminaalien mukaan.',
  valid: 'Lentoasemamarginaalit täyttävät antamasi rajat.',
  selected: 'Laskelmaan valittu lento', stale: 'Matkaseurue vaihtui. Hae lentohinta uudelleen tai syötä uusi hinta.',
  unknown: 'Avoin', subtotal: 'Tunnetut kulut', total: 'Kustannusarvio', transfers: 'Suomen siirtymät',
  outbound: 'Meno', inbound: 'Paluu', time: 'Kesto ovelta ovelle',
  resultHint: 'Kesto lasketaan hinnoitellulle HSL-ketjulle, kun lentoasemamarginaalit täyttyvät. Auton ja taksin aika jää avoimeksi.',
  estimateHint: 'Kustannusarvio perustuu syötettyihin hintoihin. Hinnat ja yhteyksien saatavuus voivat muuttua.',
};
const en: typeof fi = {
  deadlineTitle: 'When do you need to arrive?',
  destinationBy: 'Arrive at the destination by (UK time)',
  returnBy: 'Be back by (Finnish time)',
  deadlineError: 'Check the deadline times and their order.',
  title: 'Door-to-door journey',
  hint: 'Combine the Finnish transfers above with your flights and UK connections. Enter times in each country’s local time.',
  times: ['Flight departs Finland', 'Flight arrives in the UK', 'Transfer departs UK airport', 'Arrive at destination address',
    'Leave destination address', 'Arrive at UK airport', 'Flight departs the UK', 'Flight arrives in Finland'],
  costs: ['Flight quote (€)', 'Baggage, seats and other compulsory extras (€)', 'UK outbound transfer (€ or £)', 'UK return transfer (€ or £)'],
  costHint: 'Enter prices for your whole party. Enter 0 if the cost is covered elsewhere or is free.',
  before: 'Allow before departure (min)', after: 'Allow after landing (min)',
  buffers: ['Before departure in Finland', 'After landing in the UK', 'Before departure in the UK', 'After landing in Finland'],
  manualAirport: 'UK airport', chooseAirport: 'Choose an airport',
  flightFields: 'Flights and UK transfers', costFields: 'Prices for the whole party',
  incomplete: 'Enter all times. The Finnish airport times come from the comparison above.',
  invalid_time: 'Check the local times. A clock change can skip or repeat a time.',
  fillAirport: 'Copy Finnish airport times to the transfer comparison', airportFilled: 'Times copied. Run the transfer search above.',
  invalid_order: 'Check the order of events and the dates.',
  short_buffer: 'At least one airport buffer is below the limit you entered.',
  missing_limits: 'Enter the required time before and after each flight, allowing for baggage and terminals.',
  valid: 'The airport buffers meet your limits.',
  selected: 'Flight selected for comparison', stale: 'The party changed. Search again or enter a new fare.',
  unknown: 'Unknown', subtotal: 'Known costs', total: 'Estimated total', transfers: 'Finnish transfers',
  outbound: 'Outbound', inbound: 'Return', time: 'Door-to-door time',
  resultHint: 'Door-to-door times are calculated for the priced HSL option when the airport buffers are met. Car and taxi times are unknown.',
  estimateHint: 'Totals are based on the prices entered. Prices and availability can change.',
};

type Props = {
  sharedSearch: import('./flight-chain-comparison').SharedSearch;
  airportBuffer?: number;
  walkLimit: WalkLimit;
  finnishPairs: WorkPair[];
  includeWork: boolean;
  workSettings: ReactNode;
  language: 'fi' | 'en-GB';
  adults: number;
  childAges: string[];
  airportArrival: string;
  airportDeparture: string;
  onAirportTimes: (entry: string, exit: string) => void;
  hslOut: Itinerary | null;
  hslBack: Itinerary | null;
  options: { label: string; cost: number | null }[];
};

export function JourneyComparison({ sharedSearch, airportBuffer, walkLimit, finnishPairs, includeWork, workSettings, language, adults, childAges, airportArrival, airportDeparture, onAirportTimes, hslOut, hslBack, options }: Props) {
  const words = language === 'fi' ? fi : en;
  const [destinationBy, setDestinationBy] = useState('');
  const [returnBy, setReturnBy] = useState('');
  const deadlines = journeyDeadlines(destinationBy, returnBy, 'either');
  const [times, setTimes] = useState({
    outboundFlight: '', ukLanding: '', ukTransferDeparture: '', destinationArrival: '',
    destinationDeparture: '', ukTransferArrival: '', returnFlight: '', finlandLanding: '',
  });
  const [selectedUk, setSelectedUk] = useState<Partial<Record<'outbound' | 'return', UkRoute>>>({});
  const [gbpRate, setGbpRate] = useState<number | null>(null);
  const [costs, setCosts] = useState({ flights: '', extras: '', ukOut: '', ukBack: '' });
  const [flight, setFlight] = useState<{ outboundAirport: string; returnAirport: string; party: string } | null>(null);
  const [manualAirport, setManualAirport] = useState('');
  const party = JSON.stringify([adults, childAges]);
  const staleFlight = flight !== null && flight.party !== party;

  function chooseFlight(offer: RoutedFlightOffer) {
    setTimes({
      outboundFlight: offer.outbound.departure, ukLanding: offer.outbound.arrival,
      ukTransferDeparture: '', destinationArrival: '', destinationDeparture: '', ukTransferArrival: '',
      returnFlight: offer.inbound.departure, finlandLanding: offer.inbound.arrival,
    });
    setCosts({ flights: offer.price?.currency === 'EUR' ? String(offer.price.amount) : '', extras: '', ukOut: '', ukBack: '' });
    setFlight({ outboundAirport: offer.outboundAirport, returnAirport: offer.returnAirport, party });
    setManualAirport(offer.outboundAirport);
    setSelectedUk({});
    setSelection(previous => previous + 1);
    setAirportFilled(false);
  }

  const [selection, setSelection] = useState(0);
  const [before, setBefore] = useState(airportBuffer?.toString() ?? '');
  const [after, setAfter] = useState('');
  const [airportFilled, setAirportFilled] = useState(false);
  const suggested = finnishAirportTimes(times.outboundFlight, times.finlandLanding, nonNegative(before), nonNegative(after));
  const check = checkJourney({ ...times, airportArrival, airportDeparture }, nonNegative(before), nonNegative(after));
  const flightPrice = staleFlight ? null : nonNegative(costs.flights);
  const extrasPrice = nonNegative(costs.extras);
  const ukOut = ukFare(costs.ukOut);
  const ukBack = ukFare(costs.ukBack);
  const enteredCosts = [flightPrice, extrasPrice, ukFareInEur(ukOut, gbpRate), ukFareInEur(ukBack, gbpRate)];
  const rows = options.map(option => ({ ...option, ...journeyCost([...enteredCosts, option.cost]) }))
    .sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity));
  const euro = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' });
  const money = (value: number | null) => value === null ? words.unknown : euro.format(value);
  const duration = (value: number | null) => value === null ? words.unknown : `${Math.floor(value / 60)} h ${value % 60} min`;
  const outbound = check.status === 'valid' ? doorToDoorMinutes(hslOut, check.destinationArrival, 'outbound') : null;
  const inbound = check.status === 'valid' ? doorToDoorMinutes(hslBack, check.destinationDeparture, 'return') : null;

  return <section className="panel" aria-labelledby="journey-title">
    <h2 id="journey-title">{words.title}</h2>
    <p className="note">{words.hint}</p>
    <fieldset className="transfer-quote">
      <legend>{words.deadlineTitle}</legend>
      <div className="fields">
        <label>{words.destinationBy}<input type="datetime-local" value={destinationBy} onChange={event => setDestinationBy(event.target.value)} /></label>
        <label>{words.returnBy}<input type="datetime-local" value={returnBy} onChange={event => setReturnBy(event.target.value)} /></label>
      </div>
      {!deadlines && <p role="alert">{words.deadlineError}</p>}
    </fieldset>
    <FlightSearch paymentRate={gbpRate} sharedSearch={sharedSearch} walkLimit={walkLimit} before={nonNegative(before)} after={nonNegative(after)} deadlines={deadlines} destinationDate={destinationBy.split('T')[0]} language={language} adults={adults} childAges={childAges} onSelect={chooseFlight} />
    {flight && <p className="note">{words.selected} · HEL–{flight.outboundAirport} / {flight.returnAirport}–HEL · {times.outboundFlight.replace('T', ' ')}</p>}
    {staleFlight && <p role="status" className="error">{words.stale}</p>}
    <details className="transfer-settings">
      <summary>{words.flightFields}</summary>
      <div className="fields journey-times">
        {!flight && <label>{words.manualAirport}<select value={manualAirport} onChange={event => {
          setManualAirport(event.target.value);
          setSelectedUk({});
          setSelection(previous => previous + 1);
          setTimes(previous => ({ ...previous, ukTransferDeparture: '', destinationArrival: '', destinationDeparture: '', ukTransferArrival: '' }));
          setCosts(previous => ({ ...previous, ukOut: '', ukBack: '' }));
        }}>
          <option value="">{words.chooseAirport}</option>
          {Object.entries(ukAirports).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}
        </select></label>}
        {timeKeys.map((key, index) => <label key={key}>{words.times[index]}
          <input type="datetime-local" value={times[key]} onChange={event => {
            const value = event.target.value;
            if (flight && (key === 'outboundFlight' || key === 'ukLanding' || key === 'returnFlight' || key === 'finlandLanding')) {
              setFlight(null);
              setSelection(previous => previous + 1);
              setCosts(previous => ({ ...previous, flights: '' }));
            }
            if (key === 'ukTransferDeparture' || key === 'destinationArrival') setSelectedUk(previous => ({ ...previous, outbound: undefined }));
            if (key === 'destinationDeparture' || key === 'ukTransferArrival') setSelectedUk(previous => ({ ...previous, return: undefined }));
            setAirportFilled(false);
            setTimes(previous => ({ ...previous, [key]: value }));
          }} />
        </label>)}
        <label>{words.before}<input inputMode="numeric" value={before} onChange={event => { setBefore(event.target.value); setAirportFilled(false); }} /></label>
        <label>{words.after}<input inputMode="numeric" value={after} onChange={event => { setAfter(event.target.value); setAirportFilled(false); }} /></label>
      </div>
      {suggested && <button className="transfer-run" type="button" onClick={() => {
        onAirportTimes(suggested.entry, suggested.exit);
        setAirportFilled(true);
      }}>{words.fillAirport}</button>}
      {airportFilled && <p className="note" role="status">{words.airportFilled}</p>}
      <p className={check.status.startsWith('invalid') || check.status === 'short_buffer' ? 'error' : 'note'}>{words[check.status]}</p>
      {check.buffers && <ul>{check.buffers.map((buffer, index) => <li key={words.buffers[index]} className={check.short?.[index] ? 'error' : undefined}>
        {words.buffers[index]} · {buffer} min
      </li>)}</ul>}
    </details>
    <details className="transfer-settings">
      <summary>{words.costFields}</summary>
      <p className="note">{words.costHint}</p>
      <div className="fields">
        {costKeys.map((key, index) => <label key={key}>{words.costs[index]}
          <input inputMode={key.startsWith('uk') ? undefined : 'decimal'} placeholder={key.startsWith('uk') ? '£37.40' : undefined} value={costs[key]} onChange={event => {
            const value = event.target.value;
            if (key === 'flights' && staleFlight) setFlight(null);
            setCosts(previous => ({ ...previous, [key]: value }));
          }} />
        </label>)}
      </div>
    </details>
    <GbpSettings language={language} onRate={setGbpRate} />
    {workSettings}
    <UkTransferComparison key={selection} deadlines={deadlines} includeWork={includeWork} walkLimit={walkLimit} finnishPairs={finnishPairs} selectedUk={selectedUk} language={language} airport={flight?.outboundAirport ?? manualAirport} returnAirport={flight?.returnAirport ?? manualAirport}
      times={{ ...times, airportArrival, airportDeparture }} before={nonNegative(before)} after={nonNegative(after)}
      onSelectRoute={(direction, route) => {
        setSelectedUk(previous => ({ ...previous, [direction]: route }));
        if (direction === 'outbound') {
          setTimes(previous => ({ ...previous, ukTransferDeparture: route.departure, destinationArrival: route.arrival }));
          setCosts(previous => ({ ...previous, ukOut: '' }));
        } else {
          setTimes(previous => ({ ...previous, destinationDeparture: route.departure, ukTransferArrival: route.arrival }));
          setCosts(previous => ({ ...previous, ukBack: '' }));
        }
      }}
      flights={flightPrice} extras={extrasPrice} ukOut={ukOut} ukBack={ukBack} gbpRate={gbpRate} />
    {(enteredCosts.some(cost => cost !== null) || check.status === 'valid') && <>
      <div className="transfer-table"><table>
        <thead><tr><th scope="col">{words.transfers}</th><th scope="col">{words.subtotal}</th><th scope="col">{words.total}</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{money(row.subtotal)}</td><td>{money(row.total)}</td></tr>)}</tbody>
      </table></div>
      <p>{words.time} · HSL · {words.outbound} {duration(outbound)} · {words.inbound} {duration(inbound)}</p>
      <p className="note">{words.resultHint} {words.estimateHint}</p>
    </>}
  </section>;
}
