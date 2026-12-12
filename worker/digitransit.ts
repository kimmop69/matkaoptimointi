import { priceRegionalFare } from './regional-fare';
import type { Direction, DrivingEstimate, HslResult, Itinerary, Leg, Search, StopIdentifiers } from '../src/model';
import { priceHslSingleTicket, type FareProductUse } from './hsl-fare';

const endpoint = 'https://api.digitransit.fi/routing/v2/hsl/gtfs/v1';

// Coordinates are fixed to the two endpoints of the airport pilot.
const vuosaari = { latitude: 60.207231, longitude: 25.143072, label: 'Vuosaaren metroasema' };
const airport = { latitude: 60.318933, longitude: 24.968296, label: 'Helsinki-Vantaan lentoasema' };

const regionalEndpoint = 'https://api.digitransit.fi/routing/v2/finland/gtfs/v1';
const terminals = {
  TMP: [61.42023, 23.61376], TKU: [60.51128, 22.27391], VAA: [63.04344, 21.76073],
  MHQ: [60.12481, 19.90757], OUL: [64.92847, 25.37373], KEM: [65.78195, 24.58903],
  RVN: [66.55811, 25.82781], KTT: [67.6956, 24.8584], IVL: [68.6083, 27.42055], KAO: [65.98758, 29.23938],
} as const;
export type RegionalAirport = keyof typeof terminals;
export function isRegionalAirport(value: unknown): value is RegionalAirport {
  return typeof value === 'string' && Object.hasOwn(terminals, value);
}

type RoutingSearch = Pick<Search, 'direction' | 'adults' | 'childAges' | 'address' | 'walkLimit'> & { time: string; airport?: RegionalAirport };

function routeQuery(direction: Direction, driving: boolean, regional: boolean): string {
  const outbound = direction === 'to_airport';
  return `
  query AirportConnection($time: OffsetDateTime!, $origin: PlanLabeledLocationInput!, $destination: PlanLabeledLocationInput!) {
    planConnection(
      origin: $origin
      destination: $destination
      dateTime: { ${outbound ? 'latestArrival' : 'earliestDeparture'}: $time }
      preferences: { transit: { timetable: { excludeRealTimeUpdates: true } } }
      ${driving ? 'modes: { direct: [CAR], directOnly: true }' : ''}
      first: ${driving ? 1 : 5}
    ) {
      edges {
        node {
          legs {
            mode
            distance
            route { shortName longName ${regional ? 'agency { name }' : ''} }
            headsign
            fareProducts {
              id
              product { id name ${regional ? 'riderCategory { id } medium { id } ... on DefaultFareProduct { price { amount currency { code } } }' : ''} }
            }
            from { name stop { code platformCode ${regional ? 'zoneId' : ''} } }
            to { name stop { code platformCode ${regional ? 'zoneId' : ''} } }
            start { scheduledTime }
            end { scheduledTime }
          }
        }
      }
    }
  }
`;
}

type RawStop = { zoneId?: unknown; code?: unknown; platformCode?: unknown };
type RawPlace = { name?: unknown; stop?: RawStop | null };

type RawLeg = {
  mode?: unknown;
  route?: { shortName?: unknown; longName?: unknown; agency?: { name?: unknown } | null } | null;
  headsign?: unknown;
  fareProducts?: FareProductUse[] | null;
  distance?: unknown;
  from?: RawPlace | null;
  to?: RawPlace | null;
  start?: { scheduledTime?: unknown };
  end?: { scheduledTime?: unknown };
};

type RawResponse = {
  errors?: unknown[];
  data?: { planConnection?: { edges?: Array<{ node?: { legs?: RawLeg[] } }> } };
};

function time(value: unknown): string {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error('Invalid timetable timestamp');
  }
  return value;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

const transitModes = new Set(['BUS', 'RAIL', 'SUBWAY', 'TRAM', 'FERRY', 'COACH']);

function stopIdentifiers(stop: RawStop | null | undefined): StopIdentifiers | null {
  const code = text(stop?.code).trim() || null;
  const platformCode = text(stop?.platformCode).trim() || null;
  return code || platformCode ? { code, platformCode } : null;
}

function normaliseLeg(leg: RawLeg): Leg {
  const mode = text(leg.mode);
  const isTransit = transitModes.has(mode);
  const shortName = text(leg.route?.shortName).trim() || null;
  const longName = text(leg.route?.longName).trim() || null;
  const headsign = text(leg.headsign).trim() || null;
  return {
    mode,
    line: isTransit && (shortName || longName || headsign)
      ? { shortName, longName, headsign } : null,
    distanceMetres: typeof leg.distance === 'number' && Number.isFinite(leg.distance) && leg.distance >= 0
      ? leg.distance : null,
    from: text(leg.from?.name),
    to: text(leg.to?.name),
    fromStop: isTransit ? stopIdentifiers(leg.from?.stop) : null,
    toStop: isTransit ? stopIdentifiers(leg.to?.stop) : null,
    departure: time(leg.start?.scheduledTime),
    arrival: time(leg.end?.scheduledTime),
  };
}

function withinWalkLimit(legs: Leg[], walkLimitMetres: number): boolean {
  let continuousMetres = 0;
  for (const leg of legs) {
    if (leg.mode !== 'WALK') {
      continuousMetres = 0;
      continue;
    }
    if (leg.distanceMetres === null) return false;
    continuousMetres += leg.distanceMetres;
    if (continuousMetres > walkLimitMetres) return false;
  }
  return true;
}

export function normaliseResponse(result: RawResponse, search: RoutingSearch): HslResult {
  const edges = result?.data?.planConnection?.edges;
  if (result?.errors?.length || !Array.isArray(edges)) throw new Error('Unexpected routing response');

  const outbound = search.direction === 'to_airport';
  const targetTime = Date.parse(search.time);
  const itineraries: Itinerary[] = [];
  let omittedForWalking = 0;
  for (const edge of edges) {
    const raw = edge.node?.legs;
    if (!Array.isArray(raw) || !raw.length) throw new Error('Missing legs');
    const legs = raw.map(normaliseLeg);
    if (legs.some((leg, index) => !leg.mode || Date.parse(leg.departure) > Date.parse(leg.arrival) ||
        (index > 0 && Date.parse(legs[index - 1].arrival) > Date.parse(leg.departure)))) {
      throw new Error('Invalid timetable');
    }

    const transitLegs = legs.filter(leg => transitModes.has(leg.mode));
    const departure = legs[0].departure;
    const arrival = legs[legs.length - 1].arrival;
    const matchesTime = outbound ? Date.parse(arrival) <= targetTime : Date.parse(departure) >= targetTime;
    if (!transitLegs.length || !matchesTime) continue;
    if (!withinWalkLimit(legs, search.walkLimit ?? 500)) {
      omittedForWalking++;
      continue;
    }

    const walkingMetres = legs.reduce((sum, leg) => sum + (leg.mode === 'WALK' ? leg.distanceMetres ?? 0 : 0), 0);
    itineraries.push({
      legs, departure, arrival, walkingMetres,
      durationMinutes: Math.ceil((Date.parse(arrival) - Date.parse(departure)) / 60_000),
      changes: transitLegs.length - 1,
      fare: legs.every(({ mode }) => mode === 'WALK' || transitModes.has(mode))
        ? search.airport ? priceRegionalFare(raw.flatMap((leg, index) => {
          const normal = legs[index];
          if (!transitModes.has(normal.mode)) return [];
          const operator = text(leg.route?.agency?.name);
          return [{ departure: normal.departure, operator,
            description: [operator, normal.line?.shortName, normal.from, normal.to].filter(Boolean).join(' · ') || normal.mode,
            zones: [text(leg.from?.stop?.zoneId), text(leg.to?.stop?.zoneId)], fares: leg.fareProducts }];
        }), search) : priceHslSingleTicket(
          raw.filter(leg => transitModes.has(text(leg.mode))).map(leg => leg.fareProducts),
          transitLegs[0].departure,
          search,
        )
        : { status: 'unknown', amountEur: null },
    });
  }
  const order = outbound ? -1 : 1;
  itineraries.sort((a, b) => order * (Date.parse(a.departure) - Date.parse(b.departure)) || a.durationMinutes - b.durationMinutes);
  return { itineraries, omittedForWalking };
}

export class ProviderRateLimit extends Error {}

async function fetchRoutes(
  apiKey: string,
  search: RoutingSearch,
  request: typeof fetch,
  driving: boolean,
): Promise<RawResponse> {
  const local = search.address ?? vuosaari;
  const coordinates = search.airport ? terminals[search.airport] : null;
  const terminal = coordinates ? { label: search.airport!, latitude: coordinates[0], longitude: coordinates[1] } : airport;
  const outbound = search.direction === 'to_airport';
  const place = ({ label, latitude, longitude }: typeof airport) => ({
    label, location: { coordinate: { latitude, longitude } },
  });
  const variables = {
    time: search.time,
    origin: place(outbound ? local : terminal),
    destination: place(outbound ? terminal : local),
  };
  const response = await request(search.airport ? regionalEndpoint : endpoint, {
    method: 'POST',
    // Keep the subscription header on the configured origin.
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
    headers: { 'Content-Type': 'application/json', 'digitransit-subscription-key': apiKey },
    body: JSON.stringify({ query: routeQuery(search.direction, driving, Boolean(search.airport) && !driving), variables }),
  });

  if (response.status === 429) throw new ProviderRateLimit();
  if (!response.ok) throw new Error('Routing provider unavailable');
  return await response.json() as RawResponse;
}

export async function searchDigitransit(apiKey: string, search: RoutingSearch, request: typeof fetch = fetch) {
  return normaliseResponse(await fetchRoutes(apiKey, search, request, false), search);
}

export async function estimateDrive(apiKey: string, search: RoutingSearch, request: typeof fetch): Promise<DrivingEstimate | null> {
  const result = await fetchRoutes(apiKey, search, request, true);
  const routes = result?.data?.planConnection?.edges;
  if (result?.errors?.length || !Array.isArray(routes)) throw new Error('Invalid driving route response');
  const legs = routes[0]?.node?.legs?.map(normaliseLeg);
  if (!legs?.length) return null;
  const driving = legs.filter(leg => leg.mode === 'CAR');
  if (!driving.length || driving.some(leg => leg.distanceMetres === null)) return null;
  const metres = driving.reduce((total, leg) => total + (leg.distanceMetres ?? 0), 0);
  const durationMinutes = Math.ceil((Date.parse(legs.at(-1)!.arrival) - Date.parse(legs[0].departure)) / 60_000);
  return durationMinutes >= 0 ? { kilometres: Math.round(metres / 10) / 100, durationMinutes } : null;
}
