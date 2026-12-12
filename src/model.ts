export type WalkLimit = 500 | 750;

export type Direction = 'to_airport' | 'from_airport';

export type AddressLocation = { label: string; latitude: number; longitude: number };

export type Search = {
  direction: Direction;
  address?: AddressLocation;
  date: string;
  time: string;
  adults: number;
  childAges: number[];
  walkLimit?: WalkLimit;
};

export type StopIdentifiers = { code: string | null; platformCode: string | null };

export type Leg = {
  mode: string;
  from: string;
  to: string;
  fromStop: StopIdentifiers | null;
  toStop: StopIdentifiers | null;
  departure: string;
  arrival: string;
  distanceMetres: number | null;
  line: { shortName: string | null; longName: string | null; headsign: string | null } | null;
};

export type FareComponent = { name: string; amountEur: number | null; source?: string };

export type Fare =
  | { status: 'unknown'; amountEur: null; components?: FareComponent[] }
  | { status: 'published_tariff'; amountEur: number; zones: string; source: string }
  | { status: 'component_total'; amountEur: number; components: FareComponent[] };

export type Itinerary = {
  legs: Leg[];
  departure: string;
  arrival: string;
  durationMinutes: number;
  changes: number;
  walkingMetres: number | null;
  fare: Fare;
};

export type HslResult = {
  itineraries: Itinerary[];
  omittedForWalking: number;
};

export type ApiError = 'invalid_search' | 'unavailable' | 'upstream_rate_limit' | 'upstream_error';

export type DrivingEstimate = { kilometres: number; durationMinutes: number };
