import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, vi } from 'vitest';
import { handleSearch } from './index';
import { parseFlightSearch, readFlightResult } from './ignav';

const input = {
  airport: 'MAN', departure: '2027-01-18', returnDate: '2027-01-24',
  adults: 2, childAges: [1, 3, 14], lapInfants: 1,
};
const request = (body = input) => new Request('https://app.example/api/flights/search', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const offer = {
  outbound: { segments: [{
    departure_airport: 'HEL', departure_time_utc: '2027-01-18T07:00:00Z',
    arrival_airport: 'MAN', arrival_time_utc: '2027-01-18T10:00:00Z',
    marketing_carrier_code: 'XY', flight_number: '123',
  }] },
  inbound: { segments: [{
    departure_airport: 'MAN', departure_time_utc: '2027-01-24T11:00:00Z',
    arrival_airport: 'HEL', arrival_time_utc: '2027-01-24T14:00:00Z',
    marketing_carrier_code: 'XY', flight_number: '124',
  }] },
  price: { amount: 594, currency: 'EUR', status: 'verified' },
  ignav_id: 'internal-token',
};
const response = { observed_at: '2026-12-10T12:00:00Z', itineraries: [offer] };

describe('Ignav round-trip integration', () => {
  it('uses the Finnish market and maps age categories and lap seating', () => {
    const today = Temporal.PlainDate.from('2026-12-10');
    expect(parseFlightSearch(input, today)).toEqual({
      origin:'HEL', destination:'MAN', departure_date:'2027-01-18', return_date:'2027-01-24',
      adults:3, children:1, infants_in_seat:0, infants_on_lap:1, cabin_class:'economy', market:'FI',
    });
    expect(() => parseFlightSearch({ ...input, lapInfants: 2 }, today)).toThrow();
    expect(() => parseFlightSearch({ ...input, departure: '2027-01-32' }, today)).toThrow();
  });

  it('calculates elapsed times in UTC and preserves local time, currency and fare status', () => {
    const search = parseFlightSearch(input, Temporal.PlainDate.from('2026-12-10'));
    const unknownPrice = { ...offer, price: { amount: 0, currency: 'GBP' } };
    expect(readFlightResult({ ...response, itineraries: [unknownPrice, offer, { ...offer, inbound: {} }] }, search)).toEqual({
      observedAt: '2026-12-10T12:00:00Z', offers: [
        { outbound: { departure: '2027-01-18T09:00', arrival:'2027-01-18T10:00', minutes:180, numbers:['XY123'] },
          inbound: { departure:'2027-01-24T11:00', arrival:'2027-01-24T16:00', minutes:180, numbers:['XY124'] },
          price: { amount:594, currency:'EUR', status:'verified' } },
        { outbound: expect.anything(), inbound: expect.anything(), price:null },
      ],
    });
  });

  it('refuses to contact Ignav with no credentials or an exhausted app limit', async () => {
    const upstream = vi.fn<typeof fetch>();
    const bind = vi.fn(() => ({ first: async () => null }));
    const db = { prepare: vi.fn(() => ({ run: async () => undefined, bind })) };
    const env = { DB: db, IGNAV_API_KEY: 'test-key', IGNAV_FREE_REQUEST_LIMIT: '5' };
    const body = { ...input, departure: Temporal.Now.plainDateISO('Europe/Helsinki').add({ days: 7 }).toString(),
      returnDate: Temporal.Now.plainDateISO('Europe/Helsinki').add({ days: 14 }).toString() };
    expect((await handleSearch(request(body), {}, upstream)).status).toBe(503);
    expect((await handleSearch(request(body), env, upstream)).status).toBe(429);
    expect(bind).toHaveBeenCalledWith(5);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('sends one authorised round-trip request and excludes the upstream token from the response', async () => {
    const dates = Temporal.Now.plainDateISO('Europe/Helsinki');
    const body = { ...input, departure: dates.add({ days: 7 }).toString(), returnDate: dates.add({ days: 14 }).toString() };
    const flight = (leg: typeof offer.outbound, day: string) => ({
      segments: leg.segments.map(segment => ({ ...segment, departure_time_utc: day + segment.departure_time_utc.slice(10),
        arrival_time_utc: day + segment.arrival_time_utc.slice(10) })),
    });
    const upstream = vi.fn<typeof fetch>(async () => Response.json({
      ...response, itineraries: [{ ...offer, outbound: flight(offer.outbound, body.departure), inbound: flight(offer.inbound, body.returnDate) }],
    }));
    const env = { IGNAV_API_KEY:'test-key', IGNAV_FREE_REQUEST_LIMIT:'1',
      DB:{ prepare: () => ({ run: async () => undefined, bind: () => ({ first: async () => ({ attempts: 1 }) }) }) } };
    const result = await handleSearch(request(body), env, upstream);
    expect(upstream).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledWith('https://ignav.com/api/fares/round-trip', expect.objectContaining({
      headers: expect.objectContaining({ 'X-Api-Key': 'test-key' }), redirect:'manual',
    }));
    expect(result.status).toBe(200);
    const data = await result.json() as { offers: { price: { amount: number } }[] };
    expect(data.offers[0].price.amount).toBe(594);
    expect(JSON.stringify(data)).not.toContain('internal-token');
  });
});

it('separates Ignav failures without exposing provider data or retrying', async () => {
  const dates = Temporal.Now.plainDateISO('Europe/Helsinki');
  const body = { ...input, departure: dates.add({ days: 7 }).toString(), returnDate: dates.add({ days: 14 }).toString() };
  const reserve = vi.fn(async () => ({ attempts: 1 }));
  const env = { IGNAV_API_KEY: 'test-key', IGNAV_FREE_REQUEST_LIMIT: '50', DB: {
    prepare: () => ({ run: async () => undefined, bind: () => ({ first: reserve }) }),
  } };
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    const dbDown = { ...env, DB: { prepare: () => { throw new Error('private database details'); } } };
    const unused = vi.fn<typeof fetch>();
    const dbResult = await handleSearch(request(body), dbDown, unused);
    expect(await dbResult.json()).toEqual({ error: 'flights_upstream', diagnostic: { stage: 'database' } });
    expect(unused).not.toHaveBeenCalled();

    const upstream = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('private network details'))
      .mockResolvedValueOnce(Response.json({ secret: 'private API body' }, { status: 503 }))
      .mockResolvedValueOnce(new Response('private non-JSON data'))
      .mockImplementationOnce(async (_url, init) => { init?.signal?.throwIfAborted(); throw new Error('Expected abort'); });
    const diagnostics = [ { stage: 'connection' }, { stage: 'provider', upstreamStatus: 503 }, { stage: 'response' }, { stage: 'timeout' } ];
    for (const diagnostic of diagnostics) {
      if (diagnostic.stage === 'timeout') timeout.mockReturnValueOnce(AbortSignal.abort());
      const result = await handleSearch(request(body), env, upstream);
      expect(result.status).toBe(502);
      expect(result.headers.get('Cache-Control')).toBe('no-store');
      expect(await result.json()).toEqual({ error: 'flights_upstream', diagnostic });
    }
    expect(upstream).toHaveBeenCalledTimes(4);
    expect(reserve).toHaveBeenCalledTimes(4);
    expect(warn.mock.calls).toEqual([{ stage: 'database' }, ...diagnostics].map(details => [{ event: 'ignav_search_failed', ...details }]));
  } finally {
    timeout.mockRestore();
    warn.mockRestore();
  }
});

it('uses one quota reservation for a mixed airport itinerary and checks the actual airports', async () => {
  const dates = Temporal.Now.plainDateISO('Europe/Helsinki');
  const body = { ...input, airport: 'BHX', returnAirport: 'MAN', departure: dates.add({ days: 7 }).toString(),
    returnDate: dates.add({ days: 14 }).toString() };
  const leg = (original: typeof offer.outbound, day: string, from: string, to: string) => ({
    segments: original.segments.map(segment => ({ ...segment, departure_airport: from, arrival_airport: to,
      departure_time_utc: day + segment.departure_time_utc.slice(10), arrival_time_utc: day + segment.arrival_time_utc.slice(10) })),
  });
  const outbound = leg(offer.outbound, body.departure, 'HEL', 'BHX');
  const inbound = leg(offer.inbound, body.returnDate, 'MAN', 'HEL');
  const wrongInbound = leg(offer.inbound, body.returnDate, 'BHX', 'HEL');
  const reserve = vi.fn(async () => ({ attempts: 1 }));
  const upstream = vi.fn<typeof fetch>(async () => Response.json({
    ...response, itineraries: [ { ...offer, legs: [outbound, wrongInbound] }, { ...offer, legs: [outbound, inbound] } ],
  }));
  const env = { IGNAV_API_KEY: 'test-key', IGNAV_FREE_REQUEST_LIMIT: '5',
    DB: { prepare: () => ({ run: async () => undefined, bind: () => ({ first: reserve }) }) } };
  const result = await handleSearch(request(body), env, upstream);
  expect(result.status).toBe(200);
  expect(reserve).toHaveBeenCalledOnce();
  expect(upstream).toHaveBeenCalledOnce();
  expect(upstream.mock.calls[0][0]).toBe('https://ignav.com/api/fares/search');
  expect(JSON.parse(String(upstream.mock.calls[0][1]?.body))).toEqual({
    adults: 3, children: 1, infants_in_seat: 0, infants_on_lap: 1, cabin_class: 'economy', market: 'FI',
    legs: [
      { origin: 'HEL', destination: 'BHX', departure_date: body.departure },
      { origin: 'MAN', destination: 'HEL', departure_date: body.returnDate },
    ],
  });
  expect((await result.json()).offers).toEqual([expect.objectContaining({ price: offer.price })]);
  expect((await handleSearch(request({ ...body, returnAirport: 'XXX' } as typeof body), env, upstream)).status).toBe(400);
  expect(upstream).toHaveBeenCalledOnce();
});

it('accepts Tallinn and regional Finnish departure airports on the same search contract', () => {
  const today = Temporal.PlainDate.from('2026-12-10');
  for (const airport of ['TLL', 'TMP', 'RVN']) {
    expect(parseFlightSearch({ ...input, originAirport: airport }, today).origin).toBe(airport);
  }
  expect(() => parseFlightSearch({ ...input, originAirport: 'XXX' }, today)).toThrow();
  const search = parseFlightSearch({ ...input, originAirport: 'TLL' }, today);
  const toTallinn = { ...offer, outbound: { segments: offer.outbound.segments.map(segment => ({ ...segment, departure_airport: 'TLL' })) },
    inbound: { segments: offer.inbound.segments.map(segment => ({ ...segment, arrival_airport: 'TLL' })) } };
  expect(readFlightResult({ itineraries: [offer, toTallinn] }, search).offers).toEqual([
    expect.objectContaining({ outbound: expect.objectContaining({ departure: '2027-01-18T09:00' }), price: offer.price }),
  ]);
});
