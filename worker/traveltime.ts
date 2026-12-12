import type { WalkLimit } from '../src/model';
import { transitousRoutes } from './transitous';
import { Temporal } from '@js-temporal/polyfill';
import { isUkTransitAirport, londonTime, manTerminalWalkMetres, stationTransfer, ukTransitAirports, type UkTransitAirport, type UkRoute, type UkRouteOption, type UkRouteResult } from '../src/uk-transfer';

export type TravelTimeEnv = { TRAVELTIME_APP_ID?: string; TRAVELTIME_API_KEY?: string; TRANSITOUS_CONTACT?: string };
const library = { id: 'library', coords: { lat: 52.68131, lng: -1.9334 } };
function airportLocation(airport: UkTransitAirport, id: string) {
  const { lat, lng } = ukTransitAirports[airport];
  return { id, coords: { lat, lng } };
}
const range = { enabled: true, width: 3600, max_results: 3 };
const options = { transportation: { type: 'public_transport' }, properties: ['route', 'fares'] };

function parseRoute(property: unknown, outbound: boolean, limit: Temporal.Instant, walk: number, terminalWalk: number, walkLimit: WalkLimit): UkRoute {
  const { route } = property as { route: { departure_time: string; arrival_time: string; parts: unknown[] } };
  const departure = Temporal.Instant.from(route.departure_time);
  const arrival = Temporal.Instant.from(route.arrival_time);
  if (Temporal.Instant.compare(departure, arrival) >= 0 || (outbound
    ? Temporal.Instant.compare(departure, limit) < 0 : Temporal.Instant.compare(arrival, limit) > 0)) {
    throw new Error('Route outside search window');
  }
  if (!Array.isArray(route.parts) || !route.parts.length) throw new Error('Missing route parts');
  const parts = route.parts as { mode?: unknown; type?: unknown; distance?: unknown; directions?: unknown }[];
  const journeyParts: string[] = [];
  let consecutiveWalk = outbound ? terminalWalk : 0;
  let longestWalk = terminalWalk;
  let walkUnknown = false;
  let totalWalk = terminalWalk;
  let vehicles = 0;
  let changesUnknown = false;
  for (const part of parts) {
    if (typeof part.mode !== 'string') throw new Error('Invalid route part');
    if (part.mode === 'walk') {
      if (typeof part.distance === 'number' && Number.isFinite(part.distance) && part.distance >= 0) {
        consecutiveWalk += part.distance;
        totalWalk += part.distance;
        longestWalk = Math.max(longestWalk, consecutiveWalk);
      } else {
        walkUnknown = true;
      }
    } else {
      if (part.type === 'public_transport') vehicles++;
      else if (part.mode !== 'wait') changesUnknown = true;
      if (part.mode !== 'wait') consecutiveWalk = 0;
      if (typeof part.directions === 'string') journeyParts.push(part.directions);
    }
  }
  if (!outbound) longestWalk = Math.max(longestWalk, consecutiveWalk + terminalWalk);
  return {
    stationDeparture: departure.toString(), stationArrival: arrival.toString(),
    ...stationTransfer(departure, arrival, outbound, walk),
    journeyParts, longestWalk: Math.ceil(longestWalk),
    totalWalk: walkUnknown ? null : Math.ceil(totalWalk),
    changes: changesUnknown || !vehicles ? null : vehicles - 1,
    walking: longestWalk > walkLimit ? 'over_limit' : walkUnknown ? 'unknown' : 'within_reported_limit',
  };
}

export async function searchUkRoutes(input: unknown, env: TravelTimeEnv, fetcher: typeof fetch): Promise<Response> {
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  let departure: Temporal.Instant | null;
  let arrival: Temporal.Instant | null;
  let walk: number;
  let airport: UkTransitAirport;
  let returnAirport: UkTransitAirport;
  let walkLimit: WalkLimit;
  try {
    if (!input || typeof input !== 'object') throw new Error('Invalid search');
    const values = input as Record<string, unknown>;
    const returningAirport = values.returnAirport === undefined ? values.airport : values.returnAirport;
    if (!isUkTransitAirport(values.airport) || !isUkTransitAirport(returningAirport) || typeof values.walk !== 'number' || !Number.isInteger(values.walk) || values.walk < 0 || values.walk > 180) {
      throw new Error('Invalid search');
    }
    const requestedLimit = values.walkLimit === undefined ? 500 : values.walkLimit;
    if (requestedLimit !== 500 && requestedLimit !== 750) throw new Error('Invalid walking limit');
    airport = values.airport;
    returnAirport = returningAirport;
    walkLimit = requestedLimit;
    walk = values.walk;
    departure = values.outbound == null ? null : londonTime(values.outbound);
    arrival = values.return == null ? null : londonTime(values.return);
    if ((!departure && !arrival) || (departure && arrival && Temporal.Instant.compare(departure, arrival) >= 0)) {
      throw new Error('Invalid search window');
    }
  } catch {
    return json({ error: 'invalid_search' }, 400);
  }
  const contact = env.TRANSITOUS_CONTACT?.trim();
  async function fallback(contact: string) {
    const data: UkRouteResult = { source: 'Transitous' };
    const queries = [
      { direction: 'outbound', airport, time: departure },
      { direction: 'return', airport: returnAirport, time: arrival },
    ] as const;
    const results = await Promise.allSettled(queries.map(query => query.time
      ? transitousRoutes(query.airport, query.time, query.direction === 'outbound', walk, walkLimit, contact, fetcher)
      : null));
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled' && result.value !== null) data[queries[index].direction] = result.value;
      if (result.status === 'rejected') data.incomplete = true;
    }
    return data.outbound || data.return ? json(data) : json({ error: 'transitous_unavailable' }, 502);
  }
  if (!env.TRAVELTIME_APP_ID || !env.TRAVELTIME_API_KEY) {
    return contact ? fallback(contact) : json({ error: 'unavailable' }, 503);
  }

  const returnId = airport === returnAirport ? 'station' : 'return-station';
  const locations = [airportLocation(airport, 'station'), library];
  if (arrival && returnId !== 'station') locations.push(airportLocation(returnAirport, returnId));
  const departing = departure && { id: 'outbound', departure_location_id: 'station', arrival_location_ids: ['library'],
    departure_time: departure.toString(), ...options };
  const arriving = arrival && { id: 'return', arrival_location_id: returnId, departure_location_ids: ['library'],
    arrival_time: arrival.toString(), ...options };
  let response: Response;
  try {
    response = await fetcher('https://api.traveltimeapp.com/v4/routes', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', 'X-Application-Id': env.TRAVELTIME_APP_ID, 'X-Api-Key': env.TRAVELTIME_API_KEY },
      body: JSON.stringify({
        locations,
        departure_searches: departing ? [departing, { ...departing, id: 'outbound-range', range }] : undefined,
        arrival_searches: arriving ? [arriving, { ...arriving, id: 'return-range', range }] : undefined,
      }),
    });
  } catch {
    return json({ error: 'traveltime_connection' }, 502);
  }
  if (response.status === 401 || response.status === 403) {
    return json({ error: 'traveltime_auth', upstreamStatus: response.status }, 502);
  }
  if (response.status === 429) return json({ error: 'upstream_rate_limit' }, 429);
  if (response.status === 422) {
    const details = await response.json().catch(() => null) as { error_code?: unknown } | null;
    if (details?.error_code === 15) return contact ? fallback(contact) : json({ error: 'traveltime_timetable_unavailable', upstreamStatus: 422 }, 502);
  }
  if (!response.ok) return json({ error: 'upstream_error', upstreamStatus: response.status }, 502);

  try {
    const { results } = await response.json() as { results: { search_id: string; locations: { id: string; properties: unknown[] }[]; unreachable: string[] }[] };
    const data: UkRouteResult = {};
    for (const [direction, limit] of [['outbound', departure], ['return', arrival]] as const) {
      if (!limit) continue;
      const outbound = direction === 'outbound';
      // Routes returns the locations on the variable side, which is the library in both searches.
      const locationId = 'library';
      const properties = [direction, `${direction}-range`].flatMap((id, index) => {
        const result = results.find(item => item.search_id === id);
        if (!result) throw new Error('Missing search result');
        const match = result.locations.find(item => item.id === locationId);
        if (match?.properties.length) return match.properties.slice(0, index === 0 ? 1 : range.max_results);
        if (result.unreachable.includes(locationId)) return [];
        throw new Error('Invalid search result');
      });
      if (!properties.length) {
        data[direction] = [];
        continue;
      }
      const candidates = new Map<string, UkRouteOption>();
      for (const raw of properties) {
        const property = raw as { fares?: { tickets_total?: { type: string; currency: string; price: number }[] } };
        try {
          const fromStation = (outbound ? airport : returnAirport) === 'MAN';
          const route = parseRoute(property, outbound, limit, fromStation ? walk : 0, fromStation ? manTerminalWalkMetres : 0, walkLimit);
          const tickets = property.fares?.tickets_total;
          const single = Array.isArray(tickets) ? tickets.find(ticket => ticket?.type === 'single' && ticket.currency === 'GBP' &&
            Number.isFinite(ticket.price) && ticket.price > 0) : undefined;
          const key = JSON.stringify([route.stationDeparture, route.stationArrival, route.journeyParts, route.longestWalk, route.walking]);
          const previous = candidates.get(key);
          if (!previous || previous.singleFareGbp === null) candidates.set(key, { route, singleFareGbp: single?.price ?? null });
        } catch { /* An incomplete candidate does not invalidate the other options. */ }
      }
      if (!candidates.size) throw new Error('No valid route properties');
      data[direction] = Array.from(candidates.values()).sort((a, b) =>
        Number(b.route.walking === 'within_reported_limit') - Number(a.route.walking === 'within_reported_limit'));
    }
    return json(data);
  } catch {
    return json({ error: 'traveltime_response' }, 502);
  }
}
