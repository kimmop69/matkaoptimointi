import { Temporal } from '@js-temporal/polyfill';
import type { ApiError, Direction, WalkLimit } from '../src/model';
import { ProviderRateLimit, estimateDrive, isRegionalAirport, searchDigitransit } from './digitransit';
import { findAddresses, parseAddressLocation } from './address';

import { fetchGbpRate } from './gbp';
import { searchFlights, type FlightEnv } from './ignav';

import { searchUkRoutes, type TravelTimeEnv } from './traveltime';

type Env = FlightEnv & TravelTimeEnv & { DIGITRANSIT_API_KEY?: string };

function parseSearch(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('Invalid input');
  const { airport, date, time, adults, childAges, address, walkLimit = 500, direction = 'to_airport' } = input as Record<string, unknown>;
  if ((airport !== undefined && !isRegionalAirport(airport)) ||
      (direction !== 'to_airport' && direction !== 'from_airport') ||
      (walkLimit !== 500 && walkLimit !== 750) ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof time !== 'string' || !/^\d{2}:\d{2}$/.test(time) ||
      typeof adults !== 'number' || !Number.isInteger(adults) || adults < 0 || adults > 9 ||
      !Array.isArray(childAges) || adults + childAges.length < 1 || adults + childAges.length > 9 ||
      childAges.some(age => !Number.isInteger(age) || age < 0 || age > 17)) {
    throw new Error('Invalid input');
  }
  const selectedAddress = address === undefined ? undefined : parseAddressLocation(address, airport !== undefined);
  if (selectedAddress === null) throw new Error('Invalid address');
  const local = Temporal.PlainDateTime.from(`${date}T${time}`);
  const zoned = local.toZonedDateTime('Europe/Helsinki', { disambiguation: 'reject' });
  return { airport: isRegionalAirport(airport) ? airport : undefined, time: zoned.toInstant().toString(), direction: direction as Direction, walkLimit: walkLimit as WalkLimit, adults, childAges: childAges as number[], address: selectedAddress };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function error(code: ApiError, status: number): Response {
  return json({ error: code }, status);
}

export async function handleSearch(request: Request, env: Env, upstream: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/rates/gbp') {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
    try {
      const rate = await fetchGbpRate(upstream);
      if (rate) return Response.json(rate, { headers: { 'Cache-Control': 'private, max-age=900' } });
    } catch { /* The journey still accepts manually entered rates. */ }
    return error('unavailable', 503);
  }
  const flightLookup = url.pathname === '/api/flights/search';
  const ukLookup = url.pathname === '/api/uk/routes';
  const addressLookup = url.pathname === '/api/hsl/addresses';
  const driving = url.pathname === '/api/hsl/driving';
  if (!flightLookup && !ukLookup && !addressLookup && !driving && url.pathname !== '/api/hsl/search') return json({ error: 'not_found' }, 404);
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  // Require a JSON request. The endpoint does not grant CORS preflights.
  const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return error('invalid_search', 415);

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return error('invalid_search', 400);
  }

  if (ukLookup) return searchUkRoutes(input, env, upstream);
  if (flightLookup) return searchFlights(input, env, upstream);

  let load: (apiKey: string) => Promise<unknown>;
  if (addressLookup) {
    const { text, language, nationwide } = (input ?? {}) as Record<string, unknown>;
    if (typeof text !== 'string' || text.trim().length < 3 || text.length > 120 || (language !== 'fi' && language !== 'en')) {
      return error('invalid_search', 400);
    }
    load = async apiKey => ({ matches: await findAddresses(apiKey, text.trim(), language, upstream, nationwide === true) });
  } else {
    try {
      const search = parseSearch(input);
      load = apiKey => driving ? estimateDrive(apiKey, search, upstream) : searchDigitransit(apiKey, search, upstream);
    } catch {
      return error('invalid_search', 400);
    }
  }

  if (!env.DIGITRANSIT_API_KEY) return error('unavailable', 503);
  try {
    return json(await load(env.DIGITRANSIT_API_KEY));
  } catch (failure) {
    if (failure instanceof ProviderRateLimit) return error('upstream_rate_limit', 429);
    return error('upstream_error', 502);
  }
}

export default { fetch(request: Request, env: Env) { return handleSearch(request, env); } };
