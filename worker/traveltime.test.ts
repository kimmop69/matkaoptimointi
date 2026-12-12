import { expect, it, vi } from 'vitest';
import { handleSearch } from './index';

const env = { TRAVELTIME_APP_ID: 'test-id', TRAVELTIME_API_KEY: 'test-key' };
const search = { airport: 'MAN', outbound: '2027-07-18T11:25', return: '2027-07-24T06:50', walk: 20 };
const request = (body: object) => new Request('https://test.example/api/uk/routes', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

it('batches London summer-time searches, preserves the overnight date and separates fare estimates', async () => {
  const upstream = vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.departure_searches[0].departure_time).toBe('2027-07-18T10:25:00Z');
    expect(body.arrival_searches[0].arrival_time).toBe('2027-07-24T05:50:00Z');
    for (const queries of [body.departure_searches, body.arrival_searches]) {
      expect(queries[0].range).toBeUndefined();
      expect(queries[1].range).toEqual({ enabled: true, width: 3600, max_results: 3 });
    }
    expect(new Headers(init?.headers).get('X-Api-Key')).toBe('test-key');
    const connection = { mode: 'bus', type: 'public_transport', directions: 'Bus 60' };
    const walkingRoute = (distance: number) => ({
      departure_time: '2027-07-18T11:25:10+01:00', arrival_time: '2027-07-18T14:29:30+01:00',
      parts: [{ mode: 'walk', distance: 45 }, { mode: 'walk', distance }, connection],
    });
    return Response.json({ results: [
      { search_id: 'outbound', unreachable: [], locations: [{ id: 'library', properties: [{ route: walkingRoute(49) }] }] },
      { search_id: 'outbound-range', unreachable: [], locations: [{ id: 'library', properties: [{ route: walkingRoute(48) }, { route: {} }, {
        route: walkingRoute(48),
        fares: { tickets_total: [{ type: 'single', currency: 'GBP', price: 18.25 }] },
      }] }] },
      { search_id: 'return', unreachable: [], locations: [{ id: 'library', properties: [{
        route: { departure_time: '2027-07-23T21:38:30+01:00', arrival_time: '2027-07-24T06:49:01+01:00',
          parts: [connection, { mode: 'walk', distance: 94 }] },
      }] }] },
      { search_id: 'return-range', unreachable: ['library'], locations: [] },
    ] });
  });
  const response = await handleSearch(request(search), env, upstream);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(upstream).toHaveBeenCalledTimes(1);
  const routes = await response.json();
  expect(routes.outbound).toHaveLength(2);
  expect(routes.outbound[1].route.walking).toBe('over_limit');
  expect(routes.outbound[0]).toMatchObject({ singleFareGbp: 18.25, route: {
    departure: '2027-07-18T11:05', arrival: '2027-07-18T14:30', journeyParts: ['Bus 60'], longestWalk: 500, totalWalk: 500, changes: 0, walking: 'within_reported_limit',
  } });
  expect(routes.return[0]).toMatchObject({ singleFareGbp: null, route: {
    departure: '2027-07-23T21:38', arrival: '2027-07-24T07:10', longestWalk: 501, walking: 'over_limit',
  } });
  const relaxed = await handleSearch(request({ ...search, walkLimit: 750 }), env, upstream);
  expect((await relaxed.json()).return[0].route.walking).toBe('within_reported_limit');
});

it('avoids an upstream call for missing credentials or an ambiguous London time', async () => {
  const upstream = vi.fn<typeof fetch>();
  expect((await handleSearch(request(search), {}, upstream)).status).toBe(503);
  expect((await handleSearch(request({ ...search, outbound: '2027-10-31T01:30' }), env, upstream)).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});

it('reports an unreachable departure in an arrival search and distinguishes rate limiting', async () => {
  const returnOnly = request({ ...search, outbound: null });
  const unreachable = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ results: [
    { search_id: 'return', locations: [], unreachable: ['library'] },
    { search_id: 'return-range', locations: [], unreachable: ['library'] },
  ] }));
  expect(await (await handleSearch(returnOnly, env, unreachable)).json()).toEqual({ return: [] });
  const limited = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }));
  expect((await handleSearch(request(search), env, limited)).status).toBe(429);
});

it('separates authentication, connectivity and response errors without returning upstream content', async () => {
  const upstream = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('provider details', { status: 401 }))
    .mockRejectedValueOnce(new Error('connection failed'))
    .mockResolvedValueOnce(Response.json({ results: [] }));
  const results = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await handleSearch(request(search), env, upstream);
    expect(response.status).toBe(502);
    results.push(await response.json());
  }
  expect(results).toEqual([
    { error: 'traveltime_auth', upstreamStatus: 401 },
    { error: 'traveltime_connection' },
    { error: 'traveltime_response' },
  ]);
  expect(upstream.mock.calls[0][1]?.redirect).toBe('manual');
});

it('distinguishes a missing timetable from other 422 responses', async () => {
  const upstream = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error_code: 15, additional_info: { private: 'provider details' } }, { status: 422 }))
    .mockResolvedValueOnce(Response.json({ error_code: 2 }, { status: 422 }))
    .mockResolvedValueOnce(new Response('invalid JSON', { status: 422 }));
  for (const error of ['traveltime_timetable_unavailable', 'upstream_error', 'upstream_error']) {
    const response = await handleSearch(request(search), env, upstream);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error, upstreamStatus: 422 });
  }
});

it('routes mixed London airports from their terminals without adding the Manchester station walk', async () => {
  const upstream = vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.locations).toEqual([
      { id: 'station', coords: { lat: 51.87935, lng: -0.37549 } },
      { id: 'library', coords: { lat: 52.68131, lng: -1.9334 } },
      { id: 'return-station', coords: { lat: 51.47083, lng: -0.46 } },
    ]);
    expect(body.departure_searches[0].departure_location_id).toBe('station');
    expect(body.arrival_searches[0].arrival_location_id).toBe('return-station');
    const parts = [{ mode: 'walk', distance: 125 }, { mode: 'train', type: 'public_transport', directions: 'Train' }];
    return Response.json({ results: [
      { search_id: 'outbound', unreachable: [], locations: [{ id: 'library', properties: [{
        route: { departure_time: '2027-07-18T10:25:00Z', arrival_time: '2027-07-18T13:29:00Z', parts },
      }] }] },
      { search_id: 'outbound-range', unreachable: ['library'], locations: [] },
      { search_id: 'return', unreachable: [], locations: [{ id: 'library', properties: [{
        route: { departure_time: '2027-07-24T02:00:00Z', arrival_time: '2027-07-24T05:30:00Z', parts },
      }] }] },
      { search_id: 'return-range', unreachable: ['library'], locations: [] },
    ] });
  });
  const result = await handleSearch(request({ ...search, airport: 'LTN', returnAirport: 'LHR' }), env, upstream);
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    outbound: [{ route: { departure: '2027-07-18T11:25', longestWalk: 125, walking: 'within_reported_limit' } }],
    return: [{ route: { arrival: '2027-07-24T06:30', longestWalk: 125, walking: 'within_reported_limit' } }],
  });
  expect(upstream).toHaveBeenCalledOnce();
});
