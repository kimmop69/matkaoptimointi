import type { TravelProfile } from './travel-profile';
import { useState, type FormEvent } from 'react';
import type { AddressLocation, DrivingEstimate, HslResult, Search, WalkLimit } from './model';
import { useWorkTransfers } from './work-transfer-settings';
import { JourneyComparison } from './journey-comparison';
import { fastestPricedHsl, timedFinnishLeg, type FinnishLeg, type FinnishPair } from './journey';
import { drivingCost, nonNegative, parkingAreas, parkingDuration, parkingPrice, parkingSource, roundTrip, type ParkingArea } from './transfer-cost';

const providers = ['Bolt', 'Uber', 'Taksi Helsinki', 'Lähitaksi', 'Menevä', 'FixuTaxi'] as const;
const fi = {
  title:'Lentoasemasiirtymien vertailu', hint:'Vertaa saman seurueen menoa ja paluuta. Ajoreitti lasketaan lentoaseman terminaalille.',
  in:'Pysäköinnin alku / perillä lentoasemalla', out:'Pysäköinnin loppu / lähtö lentoasemalta', find:'Hae meno- ja paluuyhteydet',
  loading:'Haetaan yhteyksiä…', dateError:'Tarkista, että paluu on menon jälkeen ja kellonajat ovat yksiselitteiset.',
  missingRoute:'Kaikkia yhteyksiä ei saatu. Voit syöttää ajokilometrit käsin.',
  home:'Vuosaaren metroasema', outbound:'Meno', inbound:'Paluu', total:'Yhteensä', unknown:'Avoin',
  hsl:'HSL, edullisin hinnoiteltu hakutulos', car:'Oma auto', taxi:'Taksitarjoukset',
  taxiNote:'Syötä itse saamasi tarjoukset koko seurueelle euroina. Huomioi mahdollinen lastenistuin, matkatavarat ja lisämaksut.',
  fuel:'Polttoaine', electric:'Sähkö', energy:'Käyttövoima', fuelUse:'Kulutus (l/100 km)', electricUse:'Kulutus (kWh/100 km)',
  fuelPrice:'Polttoaineen hinta (€/l)', electricPrice:'Latauksen hinta (€/kWh)', km:'Meno-paluumatka (km), käsin',
  area:'Pysäköintialue', parkingCustom:'Pysäköintitarjous (€), valinnainen', parking:'Pysäköinti', energyCost:'Polttoaine tai sähkö',
  minutesOut:'Ovelta terminaaliin (min)', minutesBack:'Terminaalista ovelle (min)',
  timing:'Koko matka-ajan arvio sisältää odotuksen sekä kävelyn, jos niitä on. Arvio tarvitaan ovelta ovelle -vertailuun.',
  roadTime:'Arvioitu ajoaika', min:'min', parkingDay:'veloitusvrk', parkingSource:'Finavian hinnasto',
  parkingNote:'Julkaistu drive-in-vuorokausihinta 1–7 vrk. Enintään vuorokauden pysäköinnissä käytetään yhden päivän vertailuhintaa. Kävely ja mahdollinen hallissa kiertely lisäävät aikaa.',
  taxiWalk:'Bolt ja Uber noutavat paluussa P2:n AppRides-alueelta.',
  cheapest:'Edullisimmat hinnoitellut vaihtoehdot', mixed:'Meno ja paluu erikseen',
  costNote:'Vertailu koskee Suomen lentoasemasiirtymiä. Ajokustannus sisältää energian ja pysäköinnin. Taksien odotusaika on avoin.',
};
const en: typeof fi = {
  title:'Compare airport transfers', hint:'Compare both directions for the same party. Driving is routed to the airport terminal.',
  in:'Parking entry / airport arrival', out:'Parking exit / airport departure', find:'Find outbound and return routes',
  loading:'Finding routes…', dateError:'Check that the return is after the outbound journey and that both times are unambiguous.',
  missingRoute:'Some routes were unavailable. You can enter the driving distance manually.',
  home:'Vuosaari metro station', outbound:'Outbound', inbound:'Return', total:'Total', unknown:'Unknown',
  hsl:'HSL, lowest priced result', car:'Own car', taxi:'Taxi quotes',
  taxiNote:'Enter each quote in euros for your whole party. Include any child seat, luggage or additional charges.',
  fuel:'Fuel', electric:'Electricity', energy:'Power source', fuelUse:'Consumption (l/100 km)', electricUse:'Consumption (kWh/100 km)',
  fuelPrice:'Fuel price (€/l)', electricPrice:'Charging price (€/kWh)', km:'Manual round-trip distance (km)',
  area:'Car park', parkingCustom:'Parking quote (€), optional', parking:'Parking', energyCost:'Fuel or electricity',
  minutesOut:'Door to terminal (min)', minutesBack:'Terminal to door (min)',
  timing:'Include waiting and walking where applicable. These estimates are needed for the door-to-door comparison.',
  roadTime:'Estimated driving time', min:'min', parkingDay:'charged days', parkingSource:'Finavia price list',
  parkingNote:'Published drive-in rates for 1–7 days. Parking for up to 24 hours is compared at the one-day rate. Allow extra time for the walk and finding a space.',
  taxiWalk:'Bolt and Uber pick up from the P2 AppRides area on the return.',
  cheapest:'Lowest priced options', mixed:'Separate outbound and return options',
  costNote:'This comparison covers the airport transfers in Finland. Driving costs include energy and parking. Taxi waiting time is unknown.',
};

type DirectionCosts = { label: string; outbound: number | null; inbound: number | null };
type Comparison = { key: string; hslOut: HslResult | null; hslBack: HslResult | null; carOut: DrivingEstimate | null; carBack: DrivingEstimate | null };
type Props = {
  profile: TravelProfile | null; homeConfirmed: boolean;
  walkLimit: WalkLimit; language: 'fi' | 'en-GB'; adults: number; childAges: string[];
  outboundAddress: AddressLocation | null; inboundAddress: AddressLocation | null;
};

async function fetchResult<T>(kind: 'search' | 'driving', body: Search): Promise<T | null> {
  try {
    const response = await fetch(`/api/hsl/${kind}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return response.ok ? await response.json() as T | null : null;
  } catch {
    return null;
  }
}

export function TransferComparison({ profile, homeConfirmed, walkLimit, language, adults, childAges, outboundAddress, inboundAddress }: Props) {
  const words = language === 'fi' ? fi : en;
  const [entry, setEntry] = useState('');
  const [exit, setExit] = useState('');
  const [area, setArea] = useState<ParkingArea>('P4');
  const [energy, setEnergy] = useState('fuel');
  const [consumption, setConsumption] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [manualKm, setManualKm] = useState('');
  const [parkingQuote, setParkingQuote] = useState('');
  const [transferTimes, setTransferTimes] = useState<Record<string, string>>({});
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Comparison | null>(null);
  const [pending, setPending] = useState(false);
  const [dateWarning, setDateWarning] = useState(false);
  const backAddress = inboundAddress ?? outboundAddress;
  const key = JSON.stringify([entry, exit, adults, childAges, outboundAddress, backAddress, walkLimit]);
  const current = result?.key === key ? result : null;
  const days = parkingDuration(entry, exit);

  async function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !homeConfirmed) return;
    setDateWarning(days === null);
    if (days === null || childAges.some(age => !age.trim())) return;
    setPending(true);
    const party = { adults, walkLimit, childAges: childAges.map(Number) };
    const [outDate, outTime] = entry.split('T');
    const [backDate, backTime] = exit.split('T');
    const outbound: Search = { ...party, direction:'to_airport', date:outDate, time:outTime, address:outboundAddress ?? undefined };
    const inbound: Search = { ...party, direction:'from_airport', date:backDate, time:backTime, address:backAddress ?? undefined };
    const [hslOut, hslBack, carOut, carBack] = await Promise.all([
      fetchResult<HslResult>('search', outbound), fetchResult<HslResult>('search', inbound),
      fetchResult<DrivingEstimate>('driving', outbound), fetchResult<DrivingEstimate>('driving', inbound),
    ]);
    setResult({ key, hslOut, hslBack, carOut, carBack });
    setPending(false);
  }

  const euro = new Intl.NumberFormat(language, { style:'currency', currency:'EUR' });
  const price = (amount: number | null) => amount === null ? words.unknown : euro.format(amount);
  const computedKm = roundTrip(current?.carOut?.kilometres ?? null, current?.carBack?.kilometres ?? null);
  const km = manualKm.trim() ? nonNegative(manualKm) : computedKm;
  const energyCost = drivingCost(km, nonNegative(consumption), nonNegative(unitPrice));
  const parking = parkingQuote.trim() ? nonNegative(parkingQuote) : parkingPrice(area, days);
  const carTotal = days === null ? null : roundTrip(energyCost, parking);
  const hslOut = fastestPricedHsl(current?.hslOut?.itineraries ?? []);
  const hslBack = fastestPricedHsl(current?.hslBack?.itineraries ?? []);
  const legRows: DirectionCosts[] = [
    { label:words.hsl, outbound:hslOut?.fare.amountEur ?? null, inbound:hslBack?.fare.amountEur ?? null },
    ...providers.map(label => ({ label, outbound:nonNegative(quotes[label + ':out'] ?? ''), inbound:nonNegative(quotes[label + ':back'] ?? '') })),
  ];
  const roadMinutes = (key: string, side: 'out' | 'back') => nonNegative(transferTimes[key + ':' + side] ?? '');
  const ground = {
    taxis: legRows.slice(1).map(row => ({ ...row, outMinutes: roadMinutes(row.label, 'out'), backMinutes: roadMinutes(row.label, 'back') })),
    car: { label: words.car, outMinutes: roadMinutes('own-car', 'out'),
      backMinutes: roadMinutes('own-car', 'back'), kilometres: nonNegative(manualKm), consumption: nonNegative(consumption),
      unitPrice: nonNegative(unitPrice), parkingArea: area, parkingQuote: nonNegative(parkingQuote) },
  };
  const hslLegs = (routes: HslResult | null | undefined): FinnishLeg[] => (routes?.itineraries ?? []).map((itinerary, index) => ({
    label: `HSL ${index + 1}`, departure: itinerary.departure, arrival: itinerary.arrival, cost: itinerary.fare.amountEur, itinerary,
  }));
  const roadLeg = (name: string, side: 'out' | 'back', cost: number | null, key = name) => timedFinnishLeg(name, cost, side === 'out' ? entry : exit,
    roadMinutes(key, side), side === 'out');
  const taxis = (side: 'out' | 'back') => legRows.slice(1).flatMap(row => {
    const leg = roadLeg(row.label, side, side === 'out' ? row.outbound : row.inbound);
    return leg ? [leg] : [];
  });
  const outboundLegs = [...hslLegs(current?.hslOut), ...taxis('out')];
  const inboundLegs = [...hslLegs(current?.hslBack), ...taxis('back')];
  const finnishPairs: FinnishPair[] = outboundLegs.flatMap(outbound => inboundLegs.map(inbound => ({
    outbound, inbound, cost: roundTrip(outbound.cost, inbound.cost),
  })));
  const carOut = roadLeg(words.car, 'out', null, 'own-car');
  const carBack = roadLeg(words.car, 'back', null, 'own-car');
  if (carOut && carBack) finnishPairs.push({ outbound: carOut, inbound: carBack, cost: carTotal });
  const work = useWorkTransfers(language, homeConfirmed ? finnishPairs : [], entry, exit, adults, childAges, walkLimit, outboundAddress, backAddress, profile, homeConfirmed);
  const durationInputs = (name: string, key = name) => (['out', 'back'] as const).map(side => <label key={side}>
    {name} · {side === 'out' ? words.minutesOut : words.minutesBack}
    <input type="number" min="1" max="1440" step="1" value={transferTimes[key + ':' + side] ?? ''}
      onChange={event => {
        const value = event.target.value;
        setTransferTimes(previous => ({ ...previous, [key + ':' + side]: value }));
      }} />
  </label>);
  const cheapest = (side: 'outbound' | 'inbound') => legRows.filter(row => row[side] !== null)
    .sort((a,b) => a[side]! - b[side]!)[0];
  const cheapestOut = cheapest('outbound');
  const cheapestBack = cheapest('inbound');
  const mixedTotal = roundTrip(cheapestOut?.outbound ?? null, cheapestBack?.inbound ?? null);
  const alternatives = [
    { label:words.car, cost:carTotal },
    { label:words.mixed, cost:mixedTotal },
  ].filter(({ cost }) => cost !== null).sort((a,b) => a.cost! - b.cost!);

  return <><section className="panel" aria-labelledby="transfer-title">
    <h2 id="transfer-title">{words.title}</h2>
    <p className="note">{words.hint}</p>
    <p className="note">{words.outbound}: {outboundAddress?.label ?? words.home} · {words.inbound}: {backAddress?.label ?? words.home}</p>
    <form onSubmit={compare}>
      <fieldset disabled={pending}>
        <div className="fields">
          <label>{words.in}<input type="datetime-local" value={entry} onChange={event => { setEntry(event.target.value); setDateWarning(false); }} required /></label>
          <label>{words.out}<input type="datetime-local" value={exit} onChange={event => { setExit(event.target.value); setDateWarning(false); }} required /></label>
        </div>
        <button className="submit transfer-run" type="submit" disabled={!homeConfirmed}>{words.find}</button>
      </fieldset>
    </form>
    <p role="status" className="note">{pending ? words.loading : current && (!current.hslOut || !current.hslBack || !current.carOut || !current.carBack) ? words.missingRoute : ''}</p>
    {dateWarning && <p className="error" role="alert">{words.dateError}</p>}
    <details className="transfer-settings">
      <summary>{words.car}</summary>
      <div className="fields">
        <label>{words.energy}<select value={energy} onChange={event => { setEnergy(event.target.value); setConsumption(''); setUnitPrice(''); }}><option value="fuel">{words.fuel}</option><option value="electric">{words.electric}</option></select></label>
        <label>{energy === 'fuel' ? words.fuelUse : words.electricUse}<input inputMode="decimal" value={consumption} onChange={event => setConsumption(event.target.value)} /></label>
        <label>{energy === 'fuel' ? words.fuelPrice : words.electricPrice}<input inputMode="decimal" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} /></label>
        <label>{words.km}<input inputMode="decimal" value={manualKm} onChange={event => setManualKm(event.target.value)} /></label>
        <label>{words.area}<select value={area} onChange={event => { setArea(event.target.value as ParkingArea); setParkingQuote(''); }}>{parkingAreas.map(option => <option key={option}>{option}</option>)}</select></label>
        <label>{words.parkingCustom}<input inputMode="decimal" value={parkingQuote} onChange={event => setParkingQuote(event.target.value)} /></label>
      </div>
      <p className="note">{words.timing}</p>
      <div className="fields">{durationInputs(words.car, 'own-car')}</div>
      {(current?.carOut || current?.carBack) && <p>{words.roadTime} · {words.outbound} {current.carOut ? `${current.carOut.durationMinutes} ${words.min}` : words.unknown} · {words.inbound} {current.carBack ? `${current.carBack.durationMinutes} ${words.min}` : words.unknown}</p>}
      <p>{km === null ? '' : `${km.toLocaleString(language)} km · `}{words.energyCost} {price(energyCost)} · {words.parking} {price(parking)}{days !== null && ` (${days} ${words.parkingDay})`}</p>
      <p className="note">{words.parkingNote} <a href={parkingSource} target="_blank" rel="noreferrer">{words.parkingSource}</a></p>
    </details>
    <details className="transfer-settings">
      <summary>{words.taxi}</summary>
      <p className="note">{words.taxiNote} {words.taxiWalk} {words.timing}</p>
      {providers.map(name => <fieldset className="transfer-quote" key={name}>
        <legend>{name}</legend>
        <div className="fields">
          {(['out','back'] as const).map((side, index) => <label key={side}>{index === 0 ? words.outbound : words.inbound} (€)
            <input inputMode="decimal" value={quotes[name + ':' + side] ?? ''} onChange={event => {
              const value = event.target.value;
              setQuotes(previous => ({ ...previous, [name + ':' + side]: value }));
            }} /></label>)}
          {durationInputs(name)}
        </div>
      </fieldset>)}
    </details>
    <div className="transfer-table">
      <table>
        <thead><tr><th scope="col"></th><th scope="col">{words.outbound}</th><th scope="col">{words.inbound}</th><th scope="col">{words.total}</th></tr></thead>
        <tbody>
          {legRows.map(({ label, outbound, inbound }) => <tr key={label}><th scope="row">{label}</th><td>{price(outbound)}</td><td>{price(inbound)}</td><td>{price(roundTrip(outbound, inbound))}</td></tr>)}
          <tr><th scope="row">{words.car}</th><td colSpan={2}>{area}</td><td>{price(carTotal)}</td></tr>
        </tbody>
      </table>
    </div>
    {alternatives.length > 0 && <div>
      <h3>{words.cheapest}</h3>
      <ul>{alternatives.map(({ label,cost }) => <li key={label}>{label} {price(cost)}{label === words.mixed && cheapestOut && cheapestBack && ` (${words.outbound} ${cheapestOut.label}, ${words.inbound} ${cheapestBack.label})`}</li>)}</ul>
    </div>}
    <p className="note">{words.costNote}</p>
  </section>
  <JourneyComparison sharedSearch={{ allowed: homeConfirmed && work.sharedSearchAllowed, profiles: work.profiles, travellers: work.flightTravellers, individualAllowed: homeConfirmed && work.flightSearchAllowed, outboundAddress, inboundAddress: backAddress, ground }} airportBuffer={profile?.airportBuffer} walkLimit={walkLimit} language={language} adults={adults} childAges={childAges} airportArrival={entry} airportDeparture={exit} onAirportTimes={(start, end) => { setEntry(start); setExit(end); setDateWarning(false); }} hslOut={hslOut} hslBack={hslBack}
    finnishPairs={work.pairs} includeWork={work.includeWork} workSettings={work.settings}
    options={[
      { label: words.hsl, cost: roundTrip(hslOut?.fare.amountEur ?? null, hslBack?.fare.amountEur ?? null) },
      { label: words.car, cost: carTotal },
      ...legRows.slice(1).filter(row => row.outbound !== null && row.inbound !== null)
        .map(row => ({ label: row.label, cost: roundTrip(row.outbound, row.inbound) })),
      ...(mixedTotal !== null && cheapestOut?.label !== cheapestBack?.label
        ? [{ label: `${cheapestOut?.label} / ${cheapestBack?.label}`, cost: mixedTotal }] : []),
    ]} />
  </>;
}
