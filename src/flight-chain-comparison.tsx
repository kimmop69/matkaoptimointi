import { TransitousAttribution } from './transitous-attribution';
import type { FlightTraveller } from './work-transfer-settings';
import type { OriginAccess } from './origin-transfer';
import { useEffect, useRef, useState } from 'react';
import { compareChainEstimates, compareFlightChains, type FlightChain, type GroundSettings } from './flight-chain';
import type { GbpRate } from './gbp';
import { servesBurntwood, type OriginAirport, type RoutedFlightOffer } from './flight-model';
import type { journeyDeadlines } from './journey-deadlines';
import type { AddressLocation, WalkLimit } from './model';
import { isUkTransitAirport, ukTransitAirports } from './uk-transfer';
import type { WorkProfile } from './workdays';

export type SharedSearch = { allowed: boolean; individualAllowed: boolean; travellers: FlightTraveller[]; profiles: WorkProfile[]; outboundAddress: AddressLocation | null; inboundAddress: AddressLocation | null; ground: GroundSettings };
type Props = {
  offers: RoutedFlightOffer[]; originAccess: Partial<Record<OriginAirport, OriginAccess>>; sharedSearch: SharedSearch; adults: number; childAges: string[];
  walkLimit: WalkLimit; before: number | null; after: number | null;
  paymentRate: number | null;
  deadlines: ReturnType<typeof journeyDeadlines>; language: 'fi' | 'en-GB';
};

export function FlightChainComparison({ offers, originAccess, sharedSearch, adults, childAges, walkLimit, before, after, paymentRate, deadlines, language }: Props) {
  const fi = language === 'fi';
  const limit = 9;
  const [picked, setPicked] = useState(() => {
    const pairs = new Set<string>();
    const firstPerPair = offers.flatMap((offer, index) => {
      const pair = `${offer.originAirport}/${offer.outboundAirport}/${offer.returnAirport}`;
      if (pairs.has(pair) || pairs.size >= limit) return [];
      pairs.add(pair);
      return [index];
    });
    if (pairs.size === 1) return offers.slice(0, 3).map((_, index) => index);
    return firstPerPair;
  });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ key: string; rows: FlightChain[]; reference: GbpRate | null }>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const key = JSON.stringify([sharedSearch, originAccess, walkLimit, before, after, paymentRate, deadlines, picked,
    sharedSearch.profiles.map(profile => [...(profile.paidDates ?? [])])]);
  const configured = picked.some(index => offers[index].originAirport === 'HEL' || offers[index].originAirport === 'TLL'
    ? sharedSearch.allowed : sharedSearch.individualAllowed);
  const ready = configured && deadlines && Number.isInteger(before) && Number.isInteger(after) && picked.length >= 1;
  const rows = result?.key === key ? result.rows : [];
  const ranked = [...rows].sort((a, b) => a.chain && b.chain ? compareChainEstimates(a.chain, b.chain) :
    Number(Boolean(b.chain)) - Number(Boolean(a.chain)));
  const hasEstimates = ranked.some(row => row.chain?.estimate != null);
  const reference = result?.key === key ? result.reference : null;
  const money = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' });
  const pounds = new Intl.NumberFormat(language, { style: 'currency', currency: 'GBP' });
  const unknown = fi ? 'avoin' : 'unknown';
  const formatMoney = (value: number | null) => value === null ? unknown : money.format(value);
  async function run() {
    if (!ready || before === null || after === null || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setResult(undefined);
    setBusy(true);
    try {
      let reference: GbpRate | null = null;
      if (paymentRate === null) {
        reference = await fetch('/api/rates/gbp', { signal: controller.signal }).then(async reply => {
          if (!reply.ok) return null;
          const rate: GbpRate = await reply.json();
          return Number.isFinite(rate.eurPerGbp) && rate.eurPerGbp > 0 ? rate : null;
        }).catch(() => null);
      }
      if (controller.signal.aborted) return;
      const routed = picked.flatMap(index => {
        const { outboundAirport, returnAirport, ...offer } = offers[index];
        return servesBurntwood(outboundAirport) && servesBurntwood(returnAirport)
          ? [{ ...offer, outboundAirport, returnAirport }] : [];
      });
      const rows = await compareFlightChains(routed, {
        ...sharedSearch, originAccess, adults, childAges: childAges.map(Number), walkLimit, before, after, walk: 20, deadlines, eurPerGbp: paymentRate ?? reference?.eurPerGbp,
      }, controller.signal);
      if (!controller.signal.aborted) setResult({ key, rows, reference });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const ukMode = (mode: 'transit' | 'taxi') => mode === 'taxi' ? (fi ? 'taksi' : 'taxi') : (fi ? 'juna/bussi' : 'rail/bus');
  function showChain(chain: NonNullable<FlightChain['chain']>) {
    return <>
      <p>{fi ? 'Meno' : 'Outbound'} {chain.finOut} + {ukMode(chain.ukOut)} · {fi ? 'Paluu' : 'Return'} {ukMode(chain.ukBack)} + {chain.finBack}</p>
      <p><strong>{fi ? 'Vertailuarvio' : 'Estimated cost'} {formatMoney(chain.estimate)}</strong> · {Math.floor(chain.minutes / 60)} h {chain.minutes % 60} min</p>
      <p>{fi ? 'Burntwoodissa' : 'In Burntwood'} {chain.destinationArrival.replace('T', ' ')} – {chain.destinationDeparture.replace('T', ' ')}</p>
      <p>{fi ? 'Lähtö' : 'Departure'} {chain.homeDeparture.replace('T', ' ')} · {fi ? 'Perillä paluupaikassa' : 'At return address'} {chain.homeArrival.replace('T', ' ')}</p>
      <p>{fi ? 'Lento ja Suomen siirtymät, tiedossa' : 'Known flight and Finland costs'} {formatMoney(chain.known)} · {fi ? 'Ansionmenetys' : 'Lost earnings'} {formatMoney(chain.lost)}</p>
      {chain.transferFares && <details>
        <summary>{fi ? 'Kotimaan lippujen hinnat' : 'Domestic fare breakdown'}</summary>
        <ul>{(['outbound', 'inbound'] as const).flatMap(direction => chain.transferFares![direction].map((part, index) =>
          <li key={`${direction}-${index}`}>{direction === 'outbound' ? (fi ? 'Meno' : 'Outbound') : (fi ? 'Paluu' : 'Return')}
            {' · '}{part.name} · {formatMoney(part.amountEur)}
            {part.source && <> · <a href={part.source} target="_blank" rel="noreferrer">{fi ? 'Hintalähde' : 'Fare source'}</a></>}
          </li>))}</ul>
      </details>}
      <p>{fi ? 'Britannian osuus seurueelle' : 'UK party fare'} {chain.ukPartyFareGbp === null ? unknown : pounds.format(chain.ukPartyFareGbp)}
        {chain.ukFareGbp !== null && <> · {fi ? 'Kertaliput yhdelle' : 'Single fares for one'} {pounds.format(chain.ukFareGbp)}</>}</p>
    </>;
  }
  return <fieldset className="transfer-quote" disabled={busy}>
    <legend>{fi ? 'Vertaa lentojen matkaketjuja' : 'Compare flight journeys'}</legend>
    <p className="note">{fi
      ? 'Vertailuun valitaan aluksi vaihtoehtoja jokaisesta lentoasemaparista. Voit valita yhteensä enintään yhdeksän. Vertailu hakee yhteiset HSL-siirtymät ja käyttää antamiasi Suomen taksi- ja autotietoja. Burntwoodiin verrataan saatavilla olevia taksi-, juna- ja bussiyhteyksiä. Maakuntakentille haetaan joukkoliikenne kotoa tai vahvistetuista työ- ja poikkeusosoitteista. Tallinna käyttää annettuja laivavuoroja.'
      : 'The initial selection covers every airport pair. You can choose up to nine itineraries. The comparison finds shared HSL transfers and uses your Finnish taxi and car settings. It compares available taxi, rail and bus connections to Burntwood. Regional airports use public transport from home or confirmed work and alternate addresses. Tallinn uses the sailings entered above.'}</p>
    {offers.map((offer, index) => <label className="work-checkbox" key={index}>
      <input type="checkbox" checked={picked.includes(index)} disabled={picked.length >= limit && !picked.includes(index)}
        onChange={event => setPicked(event.target.checked ? [...picked, index] : picked.filter(value => value !== index))} />
      {offer.originAirport} · {offer.outboundAirport}/{offer.returnAirport} · {offer.outbound.numbers.join(', ')} · {offer.outbound.departure.replace('T', ' ')} / {offer.inbound.numbers.join(', ')} · {offer.inbound.departure.replace('T', ' ')}
    </label>)}
    <button type="button" disabled={!ready || busy} onClick={() => void run()}>{busy
      ? (fi ? 'Haetaan liityntöjä…' : 'Finding transfers…')
      : (fi ? 'Hae valittujen lentojen liitynnät' : 'Find transfers for selected flights')}</button>
    {!ready && <p className="note">{fi ? 'Tarkista valinnat ja lentoasemavaraukset. Vahvista lähtö- ja paluuosoitteet tarvittaessa.' : 'Check your selection and airport buffers. Confirm the origin and return addresses if needed.'}</p>}
    {ranked.length > 0 && <p className="note">{hasEstimates
      ? (fi ? 'Hinnoitellut arviot järjestetään hinnan mukaan. Avoimen hinnan ketjut järjestetään matka-ajan mukaan. Matkatavarat ja muut mahdolliset lisäkulut ovat avoimia.' :
        'Priced estimates are ordered by cost. Journeys with an unknown price are ordered by time. Baggage and any other extras are still unknown.')
      : (fi ? 'Ketjut ovat matka-aikajärjestyksessä. Kertalippuarvio näkyy erikseen ja kokonaishinta on avoin.' :
        'Ordered by travel time. The single-fare estimate is shown separately and the total price remains unknown.')}
      {reference && <> {fi ? 'EKP:n viitekurssi' : 'ECB reference rate'} {reference.date}, {fi ? 'ilman korttilisää' : 'excluding card markup'}.</>}
    </p>}
    {ranked.length > 0 && <p className="note">{fi
      ? 'Britannian taksit ovat arvioita julkaistuista alkaen-hinnoista ja ajoajoista. Turvaistuinlisä ja saatavuus ovat avoimia. Joukkoliikenteen vertailupiste on Burntwoodin kirjasto.'
      : 'UK taxi estimates use published starting fares and driving times. Child seat charges and availability are unknown. Public transport is routed to Burntwood Library.'} <a
      href="https://uk-transfer.com/burntwood/manchester-airport/"
      target="_blank" rel="noreferrer">MAN</a> · <a href="https://uk-transfer.com/burntwood/birmingham-airport/"
      target="_blank" rel="noreferrer">BHX</a> · <a href="https://uk-transfer.com/burntwood/east-midlands-airport/"
      target="_blank" rel="noreferrer">EMA</a></p>}
    {ranked.some(result => result.ukSource === 'Transitous') && <TransitousAttribution />}
    {ranked.map(({ offer, originAirport, airports, chain, alternatives, unavailable, partial, missingOriginAccess, ukTimetableUnavailable }, index) => <article className="route" key={index}>
      <strong>{originAirport} · {airports.outboundAirport}/{airports.returnAirport} · {offer.outbound.numbers.join(', ')} / {offer.inbound.numbers.join(', ')}</strong>
      {[airports.outboundAirport, airports.returnAirport].some(code => code === 'LHR' || code === 'LGW') &&
        <p className="note">{fi ? 'Terminaalien vertailupisteet' : 'Terminal routing points'} · {[airports.outboundAirport, airports.returnAirport]
          .filter(isUkTransitAirport).map(code => ukTransitAirports[code].label).join(' / ')}.
          {' '}{fi ? 'Tarkista lentosi terminaali ja mahdollinen terminaalinvaihto.' : 'Check your flight terminal and allow for any terminal transfer.'}</p>}
      {chain ? showChain(chain) : <p>{missingOriginAccess
        ? (fi ? 'Sopivaa liityntää ei löytynyt. Tarkista osoitteet tai lisää liityntä käsin.' : 'No suitable transfer was found. Check the addresses or add a transfer manually.')
        : unavailable ? (fi ? 'Liityntähaku jäi kesken.' : 'Transfer lookup was incomplete.') :
        (fi ? 'Hakuehdoilla ei löytynyt kokonaista ketjua.' : 'No complete journey matched the search.')}</p>}
      {ukTimetableUnavailable && <p className="note">{fi
        ? 'TravelTimella ei ole Britannian joukkoliikenteen aikatauluja valitulle ajalle.'
        : 'TravelTime has no UK public transport timetable data for the requested time.'}</p>}
      {partial && chain && <p className="note">{fi ? 'Osa liityntätiedoista jäi saamatta.' : 'Some transfer data was unavailable.'}</p>}
      {alternatives?.map((row, position) => <details className="transfer-settings" key={position}>
        <summary>{fi ? 'Vaihtoehtoinen ketju' : 'Alternative journey'} · {formatMoney(row.estimate)} · {Math.floor(row.minutes / 60)} h {row.minutes % 60} min</summary>
        {showChain(row)}
      </details>)}
    </article>)}
  </fieldset>;
}
