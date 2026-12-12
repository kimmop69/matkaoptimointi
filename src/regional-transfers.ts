import { Temporal } from '@js-temporal/polyfill';
import type { FinnishLeg } from './journey';
import type { FlightTraveller, WorkPair } from './work-transfer-settings';
import { isWorkday, separateTransfers } from './workdays';
import type { AddressLocation, HslResult, Search } from './model';

export function transitLegs(result: HslResult | null, label: string): FinnishLeg[] {
  return (result?.itineraries ?? []).map(itinerary => ({
    label, departure: itinerary.departure, arrival: itinerary.arrival, cost: itinerary.fare.amountEur, itinerary,
    fareComponents: 'components' in itinerary.fare ? itinerary.fare.components : undefined,
  }));
}

export async function regionalTravellerPairs(travellers: FlightTraveller[],
  lookup: (outbound: boolean, address: AddressLocation | undefined, party: Pick<Search, 'adults' | 'childAges'>) => Promise<HslResult | null>,
): Promise<WorkPair[]> {
  // Avoid extra requests for a party that can already travel together from home.
  if (!travellers.some(traveller => [...traveller.outbound, ...traveller.inbound].some(option => option.place !== 'home'))) return [];
  const groups = await Promise.all(travellers.map(async traveller => {
    const party = traveller.childAge === null ? { adults: 1, childAges: [] } : { adults: 0, childAges: [traveller.childAge] };
    const options = async (direction: 'outbound' | 'inbound') => {
      const outbound = direction === 'outbound';
      const choices = await Promise.all(traveller[direction].map(async ({ place, address }) => {
        if (place === 'work' && (!traveller.profile || !address)) return [];
        const routes = transitLegs(await lookup(outbound, address, party), `${traveller.label} · ${address?.label ?? 'Home'}`);
        const ordered = routes.filter(leg => {
          if (place !== 'work' || !traveller.profile) return true;
          const time = Temporal.Instant.from(outbound ? leg.departure : leg.arrival).toZonedDateTimeISO('Europe/Helsinki');
          return isWorkday(time.toPlainDate()) && (outbound
            ? Temporal.PlainTime.compare(time.toPlainTime(), traveller.profile.end) >= 0
            : Temporal.PlainTime.compare(time.toPlainTime(), traveller.profile.start) <= 0);
        }).sort((a, b) => outbound ? Date.parse(b.departure) - Date.parse(a.departure) : Date.parse(a.arrival) - Date.parse(b.arrival));
        return ordered.slice(0, 1).map(leg => ({ place, leg }));
      }));
      return choices.flat();
    };
    const [outbound, inbound] = await Promise.all([options('outbound'), options('inbound')]);
    return { profiles: traveller.profile ? [traveller.profile] : [], outbound, inbound };
  }));
  const routeId = (leg: FinnishLeg) => JSON.stringify([leg.label.slice(leg.label.indexOf(' · ') + 3),
    leg.departure, leg.arrival, leg.itinerary?.legs.map(part => [part.mode, part.from, part.to, part.departure, part.arrival])]);
  function accompanied(group: { out: FinnishLeg; back: FinnishLeg }[]) {
    return travellers.every((traveller, index) => traveller.childAge === null ||
      (['out', 'back'] as const).every(direction => group.some((adult, person) =>
        travellers[person].childAge === null && routeId(adult[direction]) === routeId(group[index][direction]))));
  }
  return separateTransfers(groups, accompanied);
}

export const chosenHomeInBothDirections = (traveller: FlightTraveller) =>
  traveller.outbound.some(({ place }) => place === 'home') &&
  traveller.inbound.some(({ place }) => place === 'home');
