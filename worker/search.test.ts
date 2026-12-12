import { describe, expect, it, vi } from 'vitest';
import { handleSearch } from './index';

const search = { date: '2027-01-18', time: '10:00', adults: 2, childAges: [3] };
const env = { DIGITRANSIT_API_KEY: 'test-secret' };
const url = 'https://test.invalid/api/hsl/search';

function input(body: unknown = search) {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function leg(mode: string, distance: number | null, start: string, end: string) {
  return {
    mode, distance, from: { name: 'Origin' }, to: { name: 'Destination' },
    start: { scheduledTime: `2027-01-18T${start}:00+02:00` },
    end: { scheduledTime: `2027-01-18T${end}:00+02:00` },
  };
}

function routed(...routes: ReturnType<typeof leg>[][]) {
  return Response.json({ data: { planConnection: { edges: routes.map(legs => ({ node: { legs } })) } } });
}

describe('airport arrival search', () => {
  it('passes the requested Helsinki arrival to Digitransit and keeps an unknown fare distinct', async () => {
    const route = [leg('WALK', 500, '08:00', '08:07'), leg('RAIL', 22_000, '08:09', '09:00')];
    const upstream = vi.fn<typeof fetch>(async () => routed(route));
    const reply = await handleSearch(input(), env, upstream);
    expect(reply.status).toBe(200);
    expect(reply.headers.get('Cache-Control')).toBe('no-store');
    const [, options] = upstream.mock.calls[0];
    const sent = JSON.parse(String(options?.body));
    expect(sent.variables.time).toBe('2027-01-18T08:00:00Z');
    expect(sent.query).toContain('latestArrival: $time');
    expect(sent).not.toHaveProperty('childAges');
    expect(new Headers(options?.headers).get('digitransit-subscription-key')).toBe('test-secret');
    expect(options?.redirect).toBe('manual');
    const result = await reply.json();
    expect(result.itineraries).toMatchObject([{
      durationMinutes: 60, walkingMetres: 500, changes: 0, fare: { status: 'unknown', amountEur: null },
    }]);
    expect(JSON.stringify(result)).not.toContain('test-secret');
  });

  it('reverses the endpoints, filters earlier departures and sorts the return options', async () => {
    const upstream = vi.fn<typeof fetch>(async () => routed(
      [leg('RAIL', 22_000, '10:10', '11:00')],
      [leg('RAIL', 22_000, '09:59', '11:00')],
      [leg('RAIL', 22_000, '10:05', '10:55')],
    ));
    const reply = await handleSearch(input({ ...search, direction: 'from_airport' }), env, upstream);
    expect(reply.status).toBe(200);
    const sent = JSON.parse(String(upstream.mock.calls[0][1]?.body));
    expect(sent.variables.origin.label).toBe('Helsinki-Vantaan lentoasema');
    expect(sent.variables.destination.label).toBe('Vuosaaren metroasema');
    expect(sent.query).toContain('earliestDeparture: $time');
    const result = await reply.json();
    expect(result.itineraries.map(({ departure }: { departure: string }) => departure)).toEqual([
      '2027-01-18T10:05:00+02:00', '2027-01-18T10:10:00+02:00',
    ]);
  });

  it('geocodes only addresses and uses the selected point in either travel direction', async () => {
    const lookup = new Request('https://test.invalid/api/hsl/addresses', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Esimerkkikatu 1', language: 'fi' }),
    });
    const good = { geometry: { type: 'Point', coordinates: [24.938, 60.17] }, properties: { label: 'Esimerkkikatu 1, Helsinki', layer: 'address' } };
    const upstream = vi.fn<typeof fetch>(async () => Response.json({
      features: [good, good, { ...good, properties: { ...good.properties, layer: 'street' } }],
    }));
    const response = await handleSearch(lookup, env, upstream);
    const matches = (await response.json()).matches;
    expect(matches).toEqual([{ label: good.properties.label, latitude: 60.17, longitude: 24.938 }]);
    const addressUrl = new URL(String(upstream.mock.calls[0][0]));
    expect(addressUrl.pathname).toBe('/geocoding/v1/search');
    expect(addressUrl.searchParams.get('layers')).toBe('address');
    expect(addressUrl.searchParams.get('text')).toBe('Esimerkkikatu 1');
    expect(addressUrl.search).not.toContain('test-secret');

    const routing = vi.fn<typeof fetch>(async () => routed());
    await handleSearch(input({ ...search, address: matches[0] }), env, routing);
    await handleSearch(input({ ...search, address: matches[0], direction: 'from_airport' }), env, routing);
    const [outbound, reverse] = routing.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).variables);
    expect(outbound.origin).toEqual({ label: good.properties.label, location: { coordinate: { latitude: 60.17, longitude: 24.938 } } });
    expect(reverse.destination).toEqual(outbound.origin);
    expect(await (await handleSearch(input({ ...search, address: { ...matches[0], latitude: 30 } }), env, routing)).json()).toEqual({ error: 'invalid_search' });
    expect(routing).toHaveBeenCalledTimes(2);
  });

  it('passes a car-only request to Digitransit and returns driving distance separately', async () => {
    const request = new Request('https://test.invalid/api/hsl/driving', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(search),
    });
    const upstream = vi.fn<typeof fetch>(async () => routed([leg('CAR', 18476, '08:00', '08:24')]));
    const route = await handleSearch(request, env, upstream);
    expect(await route.json()).toEqual({ kilometres:18.48, durationMinutes:24 });
    const sent = JSON.parse(String(upstream.mock.calls[0][1]?.body));
    expect(sent.query).toContain('modes: { direct: [CAR], directOnly: true }');
  });

  it('returns line number, route name and headsign only for public transport', async () => {
    const route = { shortName: ' 600 ', longName: 'Rautatientori–Lentoasema' };
    const legs = [
      { ...leg('WALK', 120, '08:00', '08:07'), route, headsign: 'Lentoasema' },
      { ...leg('BUS', 22_000, '08:09', '09:00'), route, headsign: 'Lentoasema' },
      leg('RAIL', 2000, '09:05', '09:12'),
    ];
    const upstream = async () => routed(legs);
    const result = await (await handleSearch(input(), env, upstream)).json();
    expect(result.itineraries[0].legs.map(({ line }: { line: unknown }) => line)).toEqual([
      null,
      { shortName: '600', longName: 'Rautatientori–Lentoasema', headsign: 'Lentoasema' },
      null,
    ]);
  });

  it('keeps boarding and alighting identifiers separate and preserves missing values', async () => {
    const legs = [
      { ...leg('WALK', 100, '08:00', '08:07'), to: { name: 'Board', stop: { code: 'H1234' } } },
      { ...leg('RAIL', 22_000, '08:09', '09:00'),
        from: { name: 'Board', stop: { code: ' H1234 ', platformCode: '2' } },
        to: { name: 'Alight', stop: { code: ' ', platformCode: '1A' } } },
      leg('WALK', 100, '09:00', '09:03'),
    ];
    const result = await (await handleSearch(input(), env, async () => routed(legs))).json();
    expect(result.itineraries[0].legs).toMatchObject([
      { toStop: null },
      { fromStop: { code: 'H1234', platformCode: '2' }, toStop: { code: null, platformCode: '1A' } },
      { fromStop: null, toStop: null },
    ]);
  });

  it('prices a single fare shared by all transit legs in the applicable HSL tariff', async () => {
    const fare = (id: string, zones: string) => [{ id, product: { id: `HSL:${zones}`, name: 'regular' } }];
    const withFares = (date: string, zones: string, secondUse = 'shared') => {
      const first = leg('BUS', 3000, '08:00', '08:15');
      const second = leg('RAIL', 22_000, '08:20', '09:00');
      return [[first, 'shared'], [second, secondUse]].map(([item, id]) => {
        const part = item as ReturnType<typeof leg>;
        return { ...part, start: {scheduledTime: part.start.scheduledTime.replace(search.date, date)},
          end: {scheduledTime: part.end.scheduledTime.replace(search.date, date)}, fareProducts: fare(String(id), zones) };
      });
    };
    const party = { ...search, childAges: [3, 7] };
    for (const [date, zones, expected] of [
      ['2026-12-15', 'BC', 8.25],
      ['2026-12-15', 'ABC', 11.25],
      ['2027-01-18', 'BC', 8.35],
      ['2027-01-18', 'ABC', 11.45],
    ] as const) {
      const reply = await handleSearch(input({...party, date}), env, async () => routed(withFares(date, zones)));
      expect((await reply.json()).itineraries[0].fare).toMatchObject({ status: 'published_tariff', amountEur: expected, zones });
    }
    const split = await handleSearch(input(party), env, async () => routed(withFares(search.date,'BC','separate')));
    expect((await split.json()).itineraries[0].fare).toEqual({ status: 'unknown', amountEur: null });
    const future = '2028-01-18';
    const unavailable = await handleSearch(input({...party, date:future}), env, async () => routed(withFares(future, 'BC')));
    expect((await unavailable.json()).itineraries[0].fare).toEqual({ status: 'unknown', amountEur: null });
  });

  it('filters a 501 m continuous walk, missing distance and arrivals past the deadline', async () => {
    const train = leg('RAIL', 22_000, '08:10', '09:00');
    const upstream = vi.fn<typeof fetch>(async () => routed(
      [leg('WALK', 250, '08:00', '08:03'), leg('WALK', 251, '08:03', '08:07'), train],
      [leg('WALK', null, '08:00', '08:07'), train],
      [leg('RAIL', 22_000, '08:10', '10:01')],
    ));
    const reply = await handleSearch(input(), env, upstream);
    expect(await reply.json()).toEqual({ itineraries: [], omittedForWalking: 2 });
  });

  it('allows a 750 m walk only with the larger limit and still excludes 751 m', async () => {
    const train = leg('RAIL', 22_000, '08:10', '09:00');
    const upstream = vi.fn<typeof fetch>(async () => routed(
      [leg('WALK', 750, '08:00', '08:07'), train],
      [leg('WALK', 751, '08:00', '08:07'), train],
    ));
    const reply = await handleSearch(input({ ...search, walkLimit: 750 }), env, upstream);
    expect(await reply.json()).toMatchObject({ itineraries: [{ walkingMetres: 750 }], omittedForWalking: 1 });
    expect((await handleSearch(input({ ...search, walkLimit: 800 }), env, upstream)).status).toBe(400);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid party values and ambiguous or nonexistent Helsinki local times without a call', async () => {
    const upstream = vi.fn<typeof fetch>();
    for (const body of [
      { ...search, childAges: [18] },
      { ...search, date: '2027-02-31' },
      { ...search, date: '2027-03-28', time: '03:30' },
      { ...search, date: '2027-10-31', time: '03:30' },
    ]) expect((await handleSearch(input(body), env, upstream)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('accepts JSON but rejects simple cross-site submissions and preflights', async () => {
    const upstream = vi.fn<typeof fetch>();
    const nonJson = new Request(url, { method: 'POST', body: JSON.stringify(search) });
    expect((await handleSearch(nonJson, env, upstream)).status).toBe(415);
    const preflight = new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://other.invalid' } });
    const reply = await handleSearch(preflight, env, upstream);
    expect(reply.status).toBe(405);
    expect(reply.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('distinguishes missing configuration, no routes, rate limits and GraphQL errors', async () => {
    const unavailable = vi.fn<typeof fetch>();
    expect((await handleSearch(input(), {}, unavailable)).status).toBe(503);
    expect(unavailable).not.toHaveBeenCalled();
    const noRoutes = await handleSearch(input(), env, async () => routed());
    expect(await noRoutes.json()).toEqual({ itineraries: [], omittedForWalking: 0 });
    const quota = await handleSearch(input(), env, async () => new Response(null, { status: 429 }));
    expect(quota.status).toBe(429);
    const redirect = await handleSearch(input(), env, async () =>
      new Response(null, { status: 307, headers: { Location: 'https://other.invalid/' } }));
    expect(redirect.status).toBe(502);
    const broken = await handleSearch(input(), env, async () => Response.json({ errors: [{ message: 'detail' }] }));
    expect(broken.status).toBe(502);
    expect(await broken.json()).toEqual({ error: 'upstream_error' });
  });
});

it('accepts a child’s section of a split party and rejects an empty route request', async () => {
  const upstream = vi.fn<typeof fetch>(async () => routed([leg('RAIL', 22_000, '08:09', '09:00')]));
  expect((await handleSearch(input({ ...search, adults: 0, childAges: [3] }), env, upstream)).status).toBe(200);
  expect((await handleSearch(input({ ...search, adults: 0, childAges: [] }), env, upstream)).status).toBe(400);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it('routes to the regional terminal via the national endpoint and leaves regional fares unknown', async () => {
  const request = new Request('https://app.example/api/hsl/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ airport: 'TMP', direction: 'to_airport', date: '2027-03-05', time: '20:00',
      adults: 1, childAges: [], address: { label: 'Test address', latitude: 61.5, longitude: 23.8 } }),
  });
  const upstream = vi.fn<typeof fetch>(async (_url, init) => {
    const { variables } = JSON.parse(String(init?.body));
    expect(variables.destination.location.coordinate).toEqual({ latitude: 61.42023, longitude: 23.61376 });
    expect(variables.origin.location.coordinate).toEqual({ latitude: 61.5, longitude: 23.8 });
    return Response.json({ data: { planConnection: { edges: [{ node: { legs: [{
      mode: 'COACH', distance: 18000, start: { scheduledTime: '2027-03-05T19:00:00+02:00' },
      end: { scheduledTime: '2027-03-05T19:45:00+02:00' },
    }] } }] } } });
  });
  const result = await handleSearch(request, { DIGITRANSIT_API_KEY: 'test-key' }, upstream);
  expect(upstream.mock.calls[0][0]).toBe('https://api.digitransit.fi/routing/v2/finland/gtfs/v1');
  expect(await result.json()).toMatchObject({ itineraries: [{ fare: { status: 'unknown', amountEur: null } }] });
});

it('prices a regional bus but keeps the dynamic train fare open for a family', async () => {
  const localBus = { ...leg('BUS', 6000, '08:30', '09:00'),
    route: { shortName: '1', agency: { name: 'Föli' } } };
  const train = { ...leg('RAIL', 80000, '07:00', '08:20'), route: { shortName: 'IC', agency: { name: 'VR' } },
    fareProducts: [{ id: 'rail', product: { id: 'VR:test', name: 'Single', price: { amount: 25, currency: { code: 'EUR' } } } }] };
  const request = (childAges: number[]) => input({ ...search, airport: 'TKU', childAges });
  const result = await handleSearch(request([3, 10]), env, async () => routed([train, localBus], [localBus]));
  const { itineraries } = await result.json();
  expect(itineraries.find((route: { legs: unknown[] }) => route.legs.length === 2).fare).toMatchObject({
    status: 'unknown', amountEur: null, components: [
      expect.objectContaining({ name: expect.stringContaining('VR'), amountEur: null }),
      expect.objectContaining({ name: 'Föli', amountEur: 8.50 }),
    ],
  });
  expect(itineraries.find((route: { legs: unknown[] }) => route.legs.length === 1).fare).toMatchObject({
    status: 'component_total', amountEur: 8.50,
  });
  const adults = await handleSearch(request([]), env, async () => routed([train, localBus]));
  expect((await adults.json()).itineraries[0].fare).toMatchObject({
    amountEur: null, components: [expect.objectContaining({ amountEur: null }), expect.objectContaining({ amountEur: 6.80 })],
  });
});

it('counts one regional ticket once across two legs and prices Nysse airport-area zones', async () => {
  const fareProducts = [{ id: 'shared', product: { id: 'NYSSE:ABC', name: 'regular' } }];
  const first = { ...leg('BUS', 1000, '08:00', '08:10'), fareProducts };
  const second = { ...leg('BUS', 1000, '08:15', '08:30'), fareProducts };
  const one = { ...first, fareProducts: undefined, route: { agency: { name: 'Nysse' } },
    from: { name: 'A', stop: { zoneId: 'A' } }, to: { name: 'C', stop: { zoneId: 'C' } } };
  const result = await handleSearch(input({ ...search, airport: 'TMP', childAges: [3] }), env,
    async () => routed([first, second], [one]));
  expect((await result.json()).itineraries.map((route: { fare: { amountEur: number; components: unknown[] } }) =>
    [route.fare.amountEur, route.fare.components.length])).toEqual([[9.8, 1], [9.8, 1]]);
});
