import { expect, it, vi } from 'vitest';
import { handleSearch } from './index';

const input = { airport: 'MAN', returnAirport: 'LHR', outbound: '2027-03-05T18:35', return: '2027-03-14T15:40', walk: 20, walkLimit: 750 };
const env = { TRANSITOUS_CONTACT: 'https://example.test/project', TRAVELTIME_APP_ID: 'test-id', TRAVELTIME_API_KEY: 'test-key' };

it('uses Transitous for unavailable TravelTime schedules and keeps a successful direction', async () => {
  const request = new Request('https://example.test/api/uk/routes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, address: 'private address' }),
  });
  const upstream = vi.fn<typeof fetch>(async (url, options) => {
    const target = new URL(String(url));
    if (target.hostname === 'api.traveltimeapp.com') return Response.json({ error_code: 15 }, { status: 422 });
    expect(target.hostname).toBe('api.transitous.org');
    expect(target.searchParams.has('address')).toBe(false);
    expect(new Headers(options?.headers).get('User-Agent')).toContain(env.TRANSITOUS_CONTACT);
    expect(new Headers(options?.headers).has('X-Api-Key')).toBe(false);
    if (target.searchParams.get('arriveBy') === 'true') {
      expect(target.searchParams.get('toPlace')).toBe('51.47083,-0.46');
      return new Response(null, { status: 429 });
    }
    expect(target.searchParams.get('fromPlace')).toBe('53.365543,-2.272369');
    const legs = [{ mode: 'WALK', distance: 124, duration: 120 }, { mode: 'BUS', routeShortName: '60', agencyName: 'Chaserider' }];
    return Response.json({ itineraries: [
      { startTime: '2027-03-05T18:34:00Z', endTime: '2027-03-05T21:44:00Z', legs },
      { startTime: '2027-03-05T19:05:00Z', endTime: '2027-03-05T21:44:00Z', legs, transfers: 0 },
      { startTime: '2027-03-05T19:10:00Z', endTime: '2027-03-05T21:49:00Z', legs: [...legs, { mode: 'WALK', distance: 0, duration: 60 }] },
    ] });
  });
  const response = await handleSearch(request, env, upstream);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    source: 'Transitous', incomplete: true,
    outbound: [
      { singleFareGbp: null, route: { departure: '2027-03-05T18:45', longestWalk: 531, walking: 'within_reported_limit', changes: 0 } },
      { singleFareGbp: null, route: { totalWalk: null, walking: 'unknown' } },
    ],
  });
  expect(upstream).toHaveBeenCalledTimes(3);
});
