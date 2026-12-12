import { Temporal } from '@js-temporal/polyfill';

export const manTerminalWalkMetres = 407;
// Use landside reference points, not runway or airport centroid coordinates.
export const ukTransitAirports = {
  MAN: { label: 'Manchester Airport Station', lat: 53.36522, lng: -2.27191 },
  LHR: { label: 'Heathrow Terminal 3', lat: 51.47083, lng: -0.46000 },
  LGW: { label: 'Gatwick South Terminal', lat: 51.15638, lng: -0.16212 },
  STN: { label: 'Stansted terminal', lat: 51.88925, lng: 0.26175 },
  LTN: { label: 'Luton terminal', lat: 51.87935, lng: -0.37549 },
  LCY: { label: 'London City terminal', lat: 51.50438, lng: 0.04937 },
  SEN: { label: 'Southend terminal', lat: 51.56998, lng: 0.70495 },
} as const;

export type UkTransitAirport = keyof typeof ukTransitAirports;
export function isUkTransitAirport(code: unknown): code is UkTransitAirport {
  return typeof code === 'string' && Object.hasOwn(ukTransitAirports, code);
}

export const travelinePlanner = 'https://www.traveline.info/plan-a-journey';

export function travelineTime(
  direction: 'outbound' | 'return', flightTime: string, margin: number | null, stationWalk: number | null
): string | null {
  if (margin === null || stationWalk === null || !Number.isInteger(margin) || !Number.isInteger(stationWalk)) return null;
  try {
    const local = (value: string) => Temporal.PlainDateTime.from(value)
      .toZonedDateTime('Europe/London', { disambiguation: 'reject' });
    const outbound = direction === 'outbound';
    const offset = (margin + stationWalk) * (outbound ? 1 : -1);
    const adjusted = local(flightTime).add({ minutes: offset }).toPlainDateTime();
    local(adjusted.toString());
    return adjusted.toString({ smallestUnit: 'minute' });
  } catch {
    return null;
  }
}

export type UkRoute = {
  stationDeparture: string;
  stationArrival: string;
  departure: string;
  arrival: string;
  journeyParts: string[];
  longestWalk: number;
  totalWalk: number | null;
  changes: number | null;
  walking: 'over_limit' | 'unknown' | 'within_reported_limit';
};

export type UkRouteOption = { route: UkRoute; singleFareGbp: number | null };
export type UkRouteResult = Partial<Record<'outbound' | 'return', UkRouteOption[]>> & { source?: 'Transitous'; incomplete?: boolean };

export function londonTime(value: unknown): Temporal.Instant {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Invalid local time');
  return Temporal.PlainDateTime.from(value).toZonedDateTime('Europe/London', { disambiguation: 'reject' }).toInstant();
}

export function stationTransfer(departure: Temporal.Instant, arrival: Temporal.Instant, outbound: boolean, walk: number) {
  const local = (time: Temporal.Instant, roundingMode: 'floor' | 'ceil') => {
    const value = time.round({ smallestUnit: 'minute', roundingMode }).toZonedDateTimeISO('Europe/London').toPlainDateTime();
    londonTime(value.toString({ smallestUnit: 'minute' }));
    return value.toString({ smallestUnit: 'minute' });
  };
  return {
    departure: local(outbound ? departure.subtract({ minutes: walk }) : departure, 'floor'),
    arrival: local(outbound ? arrival : arrival.add({ minutes: walk }), 'ceil'),
  };
}
