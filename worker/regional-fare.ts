import type { Fare, FareComponent, Search } from '../src/model';
import { priceHslSingleTicket, type FareProductUse } from './hsl-fare';

type FareLeg = { departure: string; operator: string; description: string; zones?: string[]; fares?: FareProductUse[] | null };
type Party = Pick<Search, 'adults' | 'childAges'>;
const localTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const digitSource = 'https://www.digitransit.fi/en/developers/apis/1-routing-api/itinerary-planning/';
const nysseSource = 'https://www.nysse.fi/liput-ja-hinnat/hinnasto.html';
const nysseOperator = /^(nysse|tampereen seudun joukkoliikenne|tampere regional transport)$/i;
const foliOperator = /^(föli|turun seudun joukkoliikenne|turku region public transport)$/i;
const foliSource = 'https://www.foli.fi/en/f%C3%B6li-fares-from-4-january-2027';

function localFare(leg: FareLeg, party: Party, singleLocalLeg: boolean): FareComponent | null {
  const local = localTime.format(new Date(leg.departure));
  const [day, time] = local.split(' ');
  const product = leg.fares?.length === 1 ? leg.fares[0]?.product : null;
  const explicitZones = typeof product?.id === 'string' && product.name === 'regular'
    ? /^NYSSE:(AB|BC|ABC)$/i.exec(product.id)?.[1]?.toUpperCase() : undefined;
  const [from, to] = leg.zones ?? [];
  const zones = explicitZones ?? (singleLocalLeg && !leg.fares?.length && nysseOperator.test(leg.operator) &&
    from && to && /^[ABC]$/.test(from) && /^[ABC]$/.test(to)
    ? from + to : undefined);
  if (zones && time > '04:40' && day >= '2026-12-01' && day <= '2027-12-31') {
    const wide = zones.includes('A') && zones.includes('C');
    const newer = day >= '2027-01-04';
    const adult = wide ? (newer ? 490 : 470) : (newer ? 300 : 280);
    const child = wide ? (newer ? 245 : 235) : (newer ? 150 : 140);
    const youth = wide ? 360 : (newer ? 215 : 210);
    const amount = party.adults * adult + party.childAges.reduce((sum, age) => sum + (age >= 17 ? youth : age >= 7 ? child : 0), 0);
    return { name: `Nysse ${wide ? 'ABC' : '2 zones'}`, amountEur: amount / 100, source: nysseSource };
  }
  if (singleLocalLeg && foliOperator.test(leg.operator) &&
      day >= '2026-12-01' && day <= '2027-12-31' && (!leg.fares?.length || (leg.fares.length === 1 && product?.name === 'regular'))) {
    const newer = day >= '2027-01-04';
    const night = time < '04:00' || time >= '23:00' ? 100 : 0;
    const children = party.childAges.filter(age => age >= 7 && age <= 14).length;
    const adults = party.adults + party.childAges.filter(age => age >= 15).length;
    return { name: 'Föli', amountEur: (adults * ((newer ? 340 : 315) + night) + children * ((newer ? 170 : 155) + night)) / 100,
      source: newer ? foliSource : 'https://www.foli.fi/fi/liput' };
  }
  return null;
}

function fareComponent(leg: FareLeg, party: Party, singleLocalLeg: boolean): FareComponent {
  const hsl = priceHslSingleTicket([leg.fares], leg.departure, party);
  if (hsl.status === 'published_tariff') return { name: `HSL ${hsl.zones}`, amountEur: hsl.amountEur, source: hsl.source };

  const product = leg.fares?.length === 1 ? leg.fares[0]?.product : null;
  const local = localFare(leg, party, singleLocalLeg);
  if (local) return local;

  const price = product?.price;
  if (!/^vr(?:\b|$)/i.test(leg.operator) && !party.childAges.length && party.adults > 0 && !product?.riderCategory && !product?.medium &&
      typeof price?.amount === 'number' && Number.isFinite(price.amount) && price.amount > 0 && price.currency?.code === 'EUR') {
    return { name: String(product?.name || leg.description), amountEur: Math.round(price.amount * 100) * party.adults / 100,
      source: digitSource };
  }
  return { name: leg.description, amountEur: null };
}

export function priceRegionalFare(legs: FareLeg[], party: Party): Fare {
  const uses = new Map<string, { fingerprint: string; index: number }>();
  const components: FareComponent[] = [];
  const singleNysse = legs.filter(part => nysseOperator.test(part.operator)).length === 1;
  const singleFoli = legs.filter(part => foliOperator.test(part.operator)).length === 1;
  for (const leg of legs) {
    const ticket = leg.fares?.length === 1 ? leg.fares[0] : null;
    const id = typeof ticket?.id === 'string' && typeof ticket.product?.id === 'string' ? ticket.id : null;
    const fingerprint = JSON.stringify(ticket?.product);
    const previous = id ? uses.get(id) : undefined;
    if (previous) {
      if (previous.fingerprint !== fingerprint) components[previous.index] = { name: leg.description, amountEur: null };
      continue;
    }
    if (id) uses.set(id, { fingerprint, index: components.length });
    components.push(fareComponent(leg, party, nysseOperator.test(leg.operator) ? singleNysse : foliOperator.test(leg.operator) && singleFoli));
  }
  if (!components.some(part => part.amountEur !== null) && legs.every(leg => !leg.operator)) return { status: 'unknown', amountEur: null };
  if (components.some(part => part.amountEur === null)) return { status: 'unknown', amountEur: null, components };
  return { status: 'component_total',
    amountEur: components.reduce((total, part) => total + Math.round(part.amountEur! * 100), 0) / 100, components };
}
