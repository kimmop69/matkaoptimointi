import { Temporal } from '@js-temporal/polyfill';
import type { FareComponent, Itinerary } from './model';

export type JourneyTimes = {
  airportArrival: string;
  outboundFlight: string;
  ukLanding: string;
  ukTransferDeparture: string;
  destinationArrival: string;
  destinationDeparture: string;
  ukTransferArrival: string;
  returnFlight: string;
  finlandLanding: string;
  airportDeparture: string;
};

const stops = [
  ['airportArrival', 'Europe/Helsinki'],
  ['outboundFlight', 'Europe/Helsinki'],
  ['ukLanding', 'Europe/London'],
  ['ukTransferDeparture', 'Europe/London'],
  ['destinationArrival', 'Europe/London'],
  ['destinationDeparture', 'Europe/London'],
  ['ukTransferArrival', 'Europe/London'],
  ['returnFlight', 'Europe/London'],
  ['finlandLanding', 'Europe/Helsinki'],
  ['airportDeparture', 'Europe/Helsinki'],
] as const satisfies readonly [keyof JourneyTimes, string][];

const minute = 60_000;

export function checkJourney(times: JourneyTimes, beforeFlight: number | null, afterLanding: number | null, originZone = 'Europe/Helsinki') {
  if (stops.some(([stop]) => !times[stop])) return { status: 'incomplete' } as const;

  let instants: number[];
  try {
    instants = stops.map(([stop, zone]) => Temporal.PlainDateTime.from(times[stop])
      .toZonedDateTime(zone === 'Europe/Helsinki' ? originZone : zone, { disambiguation: 'reject' }).epochMilliseconds);
  } catch {
    return { status: 'invalid_time' } as const;
  }

  const gaps = instants.slice(1).map((instant, index) => (instant - instants[index]) / minute);
  if (gaps.some(gap => gap < 0) || [1, 3, 5, 7].some(index => gaps[index] === 0)) {
    return { status: 'invalid_order' } as const;
  }

  const buffers = [gaps[0], gaps[2], gaps[6], gaps[8]];
  const required = [beforeFlight, afterLanding, beforeFlight, afterLanding];
  const short = buffers.map((buffer, index) => {
    const minimum = required[index];
    return minimum !== null && buffer < minimum;
  });
  const status = short.some(Boolean) ? 'short_buffer' : required.includes(null) ? 'missing_limits' : 'valid';
  return { status, buffers, short, destinationArrival: instants[4], destinationDeparture: instants[5] } as const;
}

export function longestHslWalk(itinerary: Itinerary | undefined): number | null {
  if (!itinerary?.legs || itinerary.walkingMetres === null) return null;
  let longest = 0;
  let current = 0;
  for (const leg of itinerary.legs) {
    if (leg.mode !== 'WALK') current = 0;
    else if (leg.distanceMetres === null) return null;
    else current += leg.distanceMetres;
    longest = Math.max(longest, current);
  }
  return longest;
}

export function fastestPricedHsl(itineraries: Itinerary[]): Itinerary | null {
  return itineraries.filter(({ fare }) => fare.amountEur !== null).sort((a, b) =>
    a.fare.amountEur! - b.fare.amountEur! || a.durationMinutes - b.durationMinutes
  )[0] ?? null;
}

export function doorToDoorMinutes(
  transfer: Pick<Itinerary, 'departure' | 'arrival'> | null,
  ukInstant: number,
  direction: 'outbound' | 'return'
): number | null {
  if (!transfer) return null;
  try {
    const home = Temporal.Instant.from(direction === 'outbound' ? transfer.departure : transfer.arrival).epochMilliseconds;
    const length = direction === 'outbound' ? ukInstant - home : home - ukInstant;
    return length > 0 ? Math.ceil(length / minute) : null;
  } catch {
    return null;
  }
}

export function journeyCost(components: (number | null)[]) {
  const cents = components.flatMap(amount => amount === null ? [] : [Math.round(amount * 100)]);
  const subtotal = cents.length ? cents.reduce((sum, amount) => sum + amount, 0) / 100 : null;
  return { subtotal, total: cents.length === components.length ? subtotal : null };
}

export function finnishAirportTimes(departure: string, arrival: string, before: number | null, after: number | null, originZone = 'Europe/Helsinki') {
  if (before === null || after === null || !Number.isInteger(before) || !Number.isInteger(after)) return null;
  try {
    const local = (value: string) => Temporal.PlainDateTime.from(value)
      .toZonedDateTime(originZone, { disambiguation: 'reject' });
    const outbound = local(departure).subtract({ minutes: before });
    const inbound = local(arrival).add({ minutes: after });
    if (Temporal.ZonedDateTime.compare(outbound, inbound) >= 0) return null;
    const format = (value: Temporal.ZonedDateTime) => value.toPlainDateTime().toString({ smallestUnit: 'minute' });
    const entry = format(outbound);
    const exit = format(inbound);
    local(entry);
    local(exit);
    return { entry, exit };
  } catch {
    return null;
  }
}

export const partyTimeValuePerHour = 30;

type JourneyValue = {
  whole: number | null;
  minutes: number | null;
  changes: number | null;
  totalWalk: number | null;
  longestWalk: number | null;
};

export function rankJourneys<T extends JourneyValue>(rows: T[]) {
  const knownFirst = (a: number | null, b: number | null) => {
    if (a === null) return b === null ? 0 : 1;
    return b === null ? -1 : a - b;
  };
  const effort = (a: T, b: T) => knownFirst(a.changes, b.changes) || knownFirst(a.totalWalk, b.totalWalk) ||
    knownFirst(a.longestWalk, b.longestWalk);
  const timed = rows.filter(row => row.minutes !== null);
  const valued = timed.filter(row => row.whole !== null);
  const value = (row: JourneyValue) => row.whole! + row.minutes! * partyTimeValuePerHour / 60;
  return {
    cheapest: [...valued].sort((a, b) => a.whole! - b.whole! || a.minutes! - b.minutes! || effort(a, b))[0],
    fastest: [...timed].sort((a, b) => a.minutes! - b.minutes! || knownFirst(a.whole, b.whole) || effort(a, b))[0],
    balance: [...valued].sort((a, b) => value(a) - value(b) || effort(a, b) || a.whole! - b.whole!)[0],
    rows: [...rows].sort((a, b) => Number(b.minutes !== null) - Number(a.minutes !== null) ||
      knownFirst(a.whole, b.whole) || knownFirst(a.minutes, b.minutes) || effort(a, b)),
  };
}


export type FinnishLeg = {
  label: string;
  departure: string;
  arrival: string;
  cost: number | null;
  itinerary?: Itinerary;
  fareComponents?: FareComponent[];
};

export type FinnishPair = { outbound: FinnishLeg; inbound: FinnishLeg; cost: number | null };

export function timedFinnishLeg(label: string, cost: number | null, time: string, minutes: number | null, outbound: boolean): FinnishLeg | null {
  if (minutes === null || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return null;
  try {
    const terminal = Temporal.PlainDateTime.from(time).toZonedDateTime('Europe/Helsinki', { disambiguation: 'reject' }).toInstant();
    const departure = outbound ? terminal.subtract({ minutes }) : terminal;
    const arrival = outbound ? terminal : terminal.add({ minutes });
    return { label, cost, departure: departure.toString(), arrival: arrival.toString() };
  } catch {
    return null;
  }
}
