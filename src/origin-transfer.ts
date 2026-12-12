import { Temporal } from '@js-temporal/polyfill';
import { journeyInstant } from './journey-deadlines';
import type { FinnishLeg } from './journey';

export type OriginTransfer = {
  outMinutes: number | null;
  backMinutes: number | null;
  outFare: number | null;
  backFare: number | null;
};

export type FerryTransfer = {
  departure: string;
  arrival: string;
  toPort: number | null;
  fromPort: number | null;
  checkIn: number | null;
  fare: number | null;
};

export type OriginAccess = OriginTransfer | { outbound: FerryTransfer; inbound: FerryTransfer };

export function ferryLeg(sailing: FerryTransfer, outbound: boolean): FinnishLeg | null {
  const { departure, arrival, toPort, fromPort, checkIn, fare } = sailing;
  if (toPort === null || fromPort === null || checkIn === null ||
      ![toPort, fromPort, checkIn].every(n => Number.isInteger(n) && n > 0) || checkIn < 30) return null;
  try {
    const start = journeyInstant(departure, outbound ? 'Europe/Helsinki' : 'Europe/Tallinn');
    const end = journeyInstant(arrival, outbound ? 'Europe/Tallinn' : 'Europe/Helsinki');
    if (Temporal.Instant.compare(start, end) >= 0) return null;
    return {
      label: outbound ? 'Helsinki–Tallinn' : 'Tallinn–Helsinki',
      departure: start.subtract({ minutes: toPort + checkIn }).toString(),
      arrival: end.add({ minutes: fromPort }).toString(),
      cost: fare,
    };
  } catch {
    return null;
  }
}
