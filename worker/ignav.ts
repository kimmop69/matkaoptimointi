import { Temporal } from '@js-temporal/polyfill';
import { originAirports, ukAirports, type FlightLeg, type FlightOffer, type FlightResult, type UkAirport, type OriginAirport } from '../src/flight-model';

export type FlightEnv = {
  IGNAV_API_KEY?: string;
  IGNAV_FREE_REQUEST_LIMIT?: string;
  DB?: {
    prepare(sql: string): {
      run(): Promise<unknown>;
      bind(value: number): { first(): Promise<unknown> };
    };
  };
};

export function parseFlightSearch(input: unknown, today = Temporal.Now.plainDateISO('Europe/Helsinki')) {
  const { airport, departure, returnDate, adults, childAges, lapInfants } = (input ?? {}) as Record<string, unknown>;
  const originAirport = (input as { originAirport?: unknown } | null)?.originAirport ?? 'HEL';
  const returnAirport = (input as { returnAirport?: unknown } | null)?.returnAirport ?? airport;
  if (typeof originAirport !== 'string' || !Object.hasOwn(originAirports, originAirport) ||
      typeof returnAirport !== 'string' || !Object.hasOwn(ukAirports, returnAirport) ||
      typeof airport !== 'string' || !Object.hasOwn(ukAirports, airport) ||
      typeof departure !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(departure) ||
      typeof returnDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate) ||
      typeof adults !== 'number' || !Number.isInteger(adults) || adults < 1 ||
      !Array.isArray(childAges) || adults + childAges.length > 9 ||
      childAges.some(age => !Number.isInteger(age) || age < 0 || age > 17) ||
      typeof lapInfants !== 'number' || !Number.isInteger(lapInfants) || lapInfants < 0 || lapInfants > adults) {
    throw new Error('Invalid flight search');
  }

  const outbound = Temporal.PlainDate.from(departure);
  const inbound = Temporal.PlainDate.from(returnDate);
  const last = today.add({ years: 1 });
  const infants = childAges.filter(age => age < 2).length;
  if (departure < today.toString() || returnDate < departure || returnDate > last.toString() || lapInfants > infants) {
    throw new Error('Invalid flight dates or infant count');
  }
  return {
    origin: originAirport as OriginAirport, destination: airport as UkAirport, departure_date: outbound.toString(), return_date: inbound.toString(),
    adults: adults + childAges.filter(age => age >= 12).length,
    children: childAges.filter(age => age >= 2 && age < 12).length,
    infants_in_seat: infants - lapInfants, infants_on_lap: lapInfants,
    cabin_class: 'economy', market: 'FI',
    ...(airport !== returnAirport ? { returnAirport: returnAirport as UkAirport } : {}),
  };
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function instant(value: unknown): Temporal.Instant {
  if (typeof value !== 'string') throw new Error('Missing flight time');
  return Temporal.Instant.from(value);
}

function readLeg(value: unknown, from: string, to: string, fromZone: string, toZone: string): FlightLeg | null {
  const { segments } = object(value);
  if (!Array.isArray(segments) || !segments.length) return null;
  const first = object(segments[0]);
  const last = object(segments.at(-1));
  if (first.departure_airport !== from || last.arrival_airport !== to) return null;
  try {
    let previous: Temporal.Instant | null = null;
    let previousAirport = from;
    const numbers: string[] = [];
    for (const raw of segments) {
      const segment = object(raw);
      const depart = instant(segment.departure_time_utc);
      const arrive = instant(segment.arrival_time_utc);
      if (segment.departure_airport !== previousAirport || typeof segment.arrival_airport !== 'string' ||
          Temporal.Instant.compare(depart, arrive) >= 0 || previous && Temporal.Instant.compare(previous, depart) > 0) return null;
      previous = arrive;
      previousAirport = segment.arrival_airport;
      const number = [segment.marketing_carrier_code, segment.flight_number].filter(part => typeof part === 'string').join('');
      numbers.push(number);
    }
    const depart = instant(first.departure_time_utc);
    const arrive = instant(last.arrival_time_utc);
    const local = (time: Temporal.Instant, zone: string) => time.toZonedDateTimeISO(zone)
      .toPlainDateTime().toString({ smallestUnit: 'minute' });
    return { departure: local(depart, fromZone), arrival: local(arrive, toZone),
      minutes: Math.ceil((arrive.epochMilliseconds - depart.epochMilliseconds) / 60_000), numbers };
  } catch {
    return null;
  }
}

export function readFlightResult(value: unknown, search: ReturnType<typeof parseFlightSearch>): FlightResult {
  const body = object(value);
  if (!Array.isArray(body.itineraries)) throw new Error('Invalid Ignav response');
  const offers: FlightOffer[] = [];
  for (const raw of body.itineraries) {
    const item = object(raw);
    const legs = Array.isArray(item.legs) ? item.legs : [];
    if (search.returnAirport && legs.length !== 2) continue;
    const originZone = search.origin === 'TLL' ? 'Europe/Tallinn' : 'Europe/Helsinki';
    const outbound = readLeg(search.returnAirport ? legs[0] : item.outbound, search.origin, search.destination, originZone, 'Europe/London');
    const inbound = readLeg(search.returnAirport ? legs[1] : item.inbound, search.returnAirport ?? search.destination, search.origin, 'Europe/London', originZone);
    if (!outbound || !inbound || !outbound.departure.startsWith(search.departure_date + 'T') ||
        !inbound.departure.startsWith(search.return_date + 'T') || inbound.departure <= outbound.arrival) continue;
    const { amount, currency, status } = object(item.price);
    const price = typeof amount === 'number' && Number.isFinite(amount) && amount > 0 && amount <= 99999 &&
      typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)
      ? { amount, currency, status: status === 'verified' ? 'verified' : 'unverified' } : null;
    offers.push({ outbound, inbound, price });
  }
  const euroPrice = (offer: FlightOffer) => offer.price?.currency === 'EUR' ? offer.price.amount : Infinity;
  offers.sort((a, b) => euroPrice(a) === euroPrice(b)
    ? a.outbound.minutes + a.inbound.minutes - b.outbound.minutes - b.inbound.minutes
    : euroPrice(a) - euroPrice(b));
  let observedAt: string | null = null;
  try { observedAt = instant(body.observed_at).toString(); } catch { /* Timestamp was not supplied. */ }
  return { offers, observedAt };
}

const flightError = (error: string, status: number) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

type FlightFailure =
  | { stage: 'database' | 'connection' | 'timeout' | 'response' }
  | { stage: 'provider'; upstreamStatus: number };

function flightFailure(diagnostic: FlightFailure): Response {
  console.warn({ event: 'ignav_search_failed', ...diagnostic });
  return Response.json({ error: 'flights_upstream', diagnostic }, {
    status: 502, headers: { 'Cache-Control': 'no-store' },
  });
}

export async function searchFlights(input: unknown, env: FlightEnv, upstream: typeof fetch): Promise<Response> {
  let search: ReturnType<typeof parseFlightSearch>;
  try { search = parseFlightSearch(input); } catch { return flightError('invalid_search', 400); }

  const cap = Number(env.IGNAV_FREE_REQUEST_LIMIT);
  if (!env.IGNAV_API_KEY || !env.DB || !Number.isInteger(cap) || cap < 1 || cap > 1000) {
    return flightError('flights_unavailable', 503);
  }

  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS ignav_usage (id INTEGER PRIMARY KEY, attempts INTEGER NOT NULL)').run();
    const reserved = await env.DB.prepare(`INSERT INTO ignav_usage(id, attempts) VALUES (1, 1)
      ON CONFLICT(id) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ? RETURNING attempts`)
      .bind(cap).first();
    if (!reserved) return flightError('flights_quota', 429);
  } catch {
    return flightFailure({ stage: 'database' });
  }

  const { returnAirport, origin, destination, departure_date, return_date, ...party } = search;
  const route = returnAirport
    ? { legs: [{ origin, destination, departure_date }, { origin: returnAirport, destination: origin, departure_date: return_date }] }
    : { origin, destination, departure_date, return_date };
  const signal = AbortSignal.timeout(20_000);
  let response: Response;
  try {
    response = await upstream(returnAirport ? 'https://ignav.com/api/fares/search' : 'https://ignav.com/api/fares/round-trip', {
      method: 'POST', redirect: 'manual', signal,
      headers: { 'X-Api-Key': env.IGNAV_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...party, ...route }),
    });
  } catch {
    return flightFailure({ stage: signal.aborted ? 'timeout' : 'connection' });
  }
  if (response.status === 402 || response.status === 429) return flightError('flights_quota', 429);
  if (!response.ok) return flightFailure({ stage: 'provider', upstreamStatus: response.status });

  try {
    return Response.json(readFlightResult(await response.json(), search), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return flightFailure({ stage: signal.aborted ? 'timeout' : 'response' });
  }
}
