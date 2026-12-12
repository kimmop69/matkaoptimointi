import { afterEach, expect, it, vi } from 'vitest';
import { compareFlightChains } from './flight-chain';
import type { OriginAccess } from './origin-transfer';
import { journeyDeadlines } from './journey-deadlines';
import { flightAirportPairs, type FlightOffer } from './flight-model';

afterEach(() => vi.unstubAllGlobals());

it('reuses identical transfers, respects the home deadline and keeps UK fare estimates separate', async () => {
  const offer: FlightOffer = {
    outbound: { departure: '2027-01-18T08:05', arrival: '2027-01-18T09:10', minutes: 185, numbers: ['AY1361'] },
    inbound: { departure: '2027-01-24T18:00', arrival: '2027-01-24T22:50', minutes: 170, numbers: ['AY1366'] },
    price: { currency: 'EUR', amount: 483, status: 'verified' },
  };
  const lookup = vi.fn(async (path: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    if (path === '/api/uk/routes') {
      const route = (departure: string, arrival: string) => ({
        route: { departure, arrival, walking: 'within_reported_limit' }, singleFareGbp: 38,
      });
      return Response.json({
        outbound: [route('2027-01-18T10:15', '2027-01-18T14:00')],
        return: [route('2027-01-24T11:00', '2027-01-24T15:40')],
      });
    }
    const outbound = input.direction === 'to_airport';
    return Response.json({ itineraries: [{
      departure: outbound ? '2027-01-18T05:10:00+02:00' : '2027-01-25T00:00:00+02:00',
      arrival: outbound ? '2027-01-18T06:00:00+02:00' : '2027-01-25T00:50:00+02:00',
      fare: { amountEur: 4 },
    }] });
  });
  vi.stubGlobal('fetch', lookup);
  const settings = { adults: 1, childAges: [], outboundAddress: null, inboundAddress: null, walkLimit: 750 as const,
    before: 120, after: 60, walk: 20, deadlines: journeyDeadlines('', '2027-01-25T00:50', 'home'), profiles: [] };
  const rows = await compareFlightChains([offer, offer], settings, new AbortController().signal);
  expect(lookup).toHaveBeenCalledTimes(3);
  expect(rows).toHaveLength(2);
  expect(rows.every(row => row.chain?.known === 491 && row.chain.ukFareGbp === 76 && row.chain.estimate === null)).toBe(true);
  const [adult] = await compareFlightChains([offer], { ...settings, eurPerGbp: 1.2 }, new AbortController().signal);
  expect(adult.chain?.estimate).toBe(582.2);
  const [family] = await compareFlightChains([offer], { ...settings, eurPerGbp: 1.2, childAges: [3] }, new AbortController().signal);
  expect(family.chain?.estimate).toBeNull();
  const [late] = await compareFlightChains([offer], { ...settings, deadlines: journeyDeadlines('', '2027-01-25T00:49', 'home') },
    new AbortController().signal);
  expect(late).toMatchObject({ chain: null, unavailable: false });
});

it('compares mixed ground transport, prices own-car parking and preserves alternatives on a provider failure', async () => {
  const offer: FlightOffer = {
    outbound: { departure: '2027-03-06T08:05', arrival: '2027-03-06T09:10', minutes: 185, numbers: ['AY1361'] },
    inbound: { departure: '2027-03-07T18:00', arrival: '2027-03-07T22:50', minutes: 170, numbers: ['AY1366'] },
    price: { currency: 'EUR', amount: 500, status: 'verified' },
  };
  const lookup = vi.fn(async (path: string, init: RequestInit) => {
    if (path === '/api/uk/routes') return new Response(null, { status: 503 });
    if (path === '/api/hsl/driving') return Response.json({ kilometres: 20, durationMinutes: 21 });
    const outbound = JSON.parse(String(init.body)).direction === 'to_airport';
    if (!outbound) return new Response(null, { status: 503 });
    return Response.json({ itineraries: [{
      departure: '2027-03-06T05:10:00+02:00', arrival: '2027-03-06T06:00:00+02:00',
      fare: { amountEur: 6.70 }, changes: 1, walkingMetres: 450,
    }] });
  });
  vi.stubGlobal('fetch', lookup);
  const settings = { adults: 2, childAges: [3], outboundAddress: null, inboundAddress: null, walkLimit: 750 as const,
    before: 120, after: 45, walk: 20, deadlines: journeyDeadlines('', '2027-03-08T00:15', 'home'), profiles: [],
    eurPerGbp: 1.2,
    ground: { taxis: [{ label: 'Taxi quote', outbound: null, inbound: 41, outMinutes: null, backMinutes: 25 }],
      car: { label: 'Own car', outMinutes: 35, backMinutes: 35, kilometres: null, consumption: 8, unitPrice: 2,
        parkingArea: 'P4' as const, parkingQuote: null } },
  };
  const [manchester] = await compareFlightChains([offer], settings, new AbortController().signal);
  expect(manchester).toMatchObject({ unavailable: false, partial: true,
    chain: { finOut: 'Own car', finBack: 'Own car', ukOut: 'taxi', ukBack: 'taxi', estimate: 824.40 } });
  expect(manchester.alternatives).toEqual(expect.arrayContaining([
    expect.objectContaining({ finOut: 'HSL', finBack: 'Taxi quote', estimate: 835.70 }),
  ]));
  const [birmingham] = await compareFlightChains([offer], { ...settings, airport: 'BHX' }, new AbortController().signal);
  expect(birmingham.chain).toMatchObject({ ukPartyFareGbp: 126, estimate: 687.60 });
  expect(lookup.mock.calls.filter(([path]) => path === '/api/uk/routes')).toHaveLength(1);
  const [mixedBhx] = await compareFlightChains([{ ...offer, outboundAirport: 'BHX', returnAirport: 'MAN' }],
    settings, new AbortController().signal);
  expect(mixedBhx.airports).toEqual({ outboundAirport: 'BHX', returnAirport: 'MAN' });
  expect(mixedBhx.chain).toMatchObject({ ukPartyFareGbp: 183, estimate: 756 });
  const [mixed] = await compareFlightChains([{ ...offer, outboundAirport: 'EMA', returnAirport: 'MAN' }],
    settings, new AbortController().signal);
  expect(mixed.airports).toEqual({ outboundAirport: 'EMA', returnAirport: 'MAN' });
  expect(mixed.chain).toMatchObject({ ukPartyFareGbp: 200, estimate: 776.40 });
  const calls = lookup.mock.calls.filter(([path]) => path === '/api/uk/routes');
  expect(calls).toHaveLength(3);
  expect(JSON.parse(String(calls[1][1].body))).toMatchObject({ airport: 'MAN', outbound: null, return: '2027-03-07T15:40' });
  const [london] = await compareFlightChains([{ ...offer, outboundAirport: 'LTN', returnAirport: 'LHR' }],
    settings, new AbortController().signal);
  expect(london).toMatchObject({ chain: null, unavailable: true });
  const londonRequest = lookup.mock.calls.filter(([path]) => path === '/api/uk/routes').at(-1)?.[1];
  expect(JSON.parse(String(londonRequest?.body))).toMatchObject({
    airport: 'LTN', returnAirport: 'LHR', outbound: '2027-03-06T09:55', return: '2027-03-07T16:00',
  });
  const [late] = await compareFlightChains([offer], { ...settings, deadlines: journeyDeadlines('', '2027-03-07T23:59', 'home') },
    new AbortController().signal);
  expect(late.chain).toBeNull();
});

it('plans same-airport searches before the six directional mixed pairs', () => {
  const same = flightAirportPairs(['MAN', 'BHX', 'EMA', 'MAN'], false);
  const mixed = flightAirportPairs(['MAN', 'BHX', 'EMA', 'MAN'], true);
  expect(mixed).toHaveLength(9);
  expect(mixed.slice(0, 3)).toEqual(same);
  expect(mixed).toContainEqual({ outboundAirport: 'BHX', returnAirport: 'MAN' });
  expect(mixed).toContainEqual({ outboundAirport: 'MAN', returnAirport: 'BHX' });
});

it('connects Tallinn flights only to ferries that meet port and flight margins', async () => {
  const offer = {
    originAirport: 'TLL' as const, outboundAirport: 'BHX' as const, returnAirport: 'BHX' as const,
    outbound: { departure: '2027-03-06T14:00', arrival: '2027-03-06T16:00', minutes: 240, numbers: ['XY123'] },
    inbound: { departure: '2027-03-07T10:00', arrival: '2027-03-07T15:00', minutes: 180, numbers: ['XY124'] },
    price: { currency: 'EUR', amount: 500, status: 'verified' },
  };
  const lookup = vi.fn();
  vi.stubGlobal('fetch', lookup);
  const ferry = { toPort: 20, fromPort: 30, checkIn: 45, fare: 35 };
  const access = {
    outbound: { ...ferry, departure: '2027-03-06T09:00', arrival: '2027-03-06T11:00' },
    inbound: { ...ferry, departure: '2027-03-07T17:00', arrival: '2027-03-07T19:00', fare: null },
  };
  const run = (originAccess: OriginAccess) => compareFlightChains([offer], {
    adults: 2, childAges: [3], outboundAddress: null, inboundAddress: null, walkLimit: 750,
    before: 120, after: 45, walk: 20, deadlines: journeyDeadlines('', '2027-03-07T20:00', 'home'), profiles: [],
    eurPerGbp: 1.2, originAccess: { TLL: originAccess },
    ground: { taxis: [], car: { label: 'Own car', outMinutes: null, backMinutes: null, kilometres: null,
      consumption: null, unitPrice: null, parkingArea: 'P4', parkingQuote: null } },
  }, new AbortController().signal);
  const [unpriced] = await run(access);
  expect(unpriced.chain).toMatchObject({ homeDeparture: '2027-03-06T07:55:00', homeArrival: '2027-03-07T19:30:00',
    ukPartyFareGbp: 126, estimate: null });
  const [priced] = await run({ ...access, inbound: { ...access.inbound, fare: 40 } });
  expect(priced.chain?.estimate).toBe(726.20);
  const [tooLate] = await run({ ...access, outbound: { ...access.outbound, arrival: '2027-03-06T11:31' } });
  expect(tooLate.chain).toBeNull();
  const [tooEarly] = await run({ ...access, inbound: { ...access.inbound, departure: '2027-03-07T16:45' } });
  expect(tooEarly.chain).toBeNull();
  expect(lookup).not.toHaveBeenCalled();
});

it('checks a regional connection from work against working hours and the airport margin', async () => {
  const offer = {
    originAirport: 'TMP' as const, outboundAirport: 'BHX' as const, returnAirport: 'BHX' as const,
    outbound: { departure: '2027-03-05T22:00', arrival: '2027-03-05T23:00', minutes: 180, numbers: ['XY123'] },
    inbound: { departure: '2027-03-07T10:00', arrival: '2027-03-07T15:00', minutes: 180, numbers: ['XY124'] },
    price: { currency: 'EUR', amount: 500, status: 'verified' },
  };
  const lookup = vi.fn(async (_path: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    expect(input.airport).toBe('TMP');
    const outbound = input.direction === 'to_airport';
    return Response.json({ itineraries: [{
      departure: outbound ? '2027-03-05T17:20:00+02:00' : '2027-03-07T16:00:00+02:00',
      arrival: outbound ? '2027-03-05T19:10:00+02:00' : '2027-03-07T18:00:00+02:00',
      fare: { amountEur: null },
    }] });
  });
  vi.stubGlobal('fetch', lookup);
  const work = { place: 'work' as const, address: { label: 'Test workplace', latitude: 60.2, longitude: 25.1 } };
  const run = (end: string) => compareFlightChains([offer], {
    adults: 1, childAges: [], outboundAddress: null, inboundAddress: null, walkLimit: 750,
    before: 120, after: 45, walk: 20, deadlines: journeyDeadlines('', '2027-03-07T20:00', 'either'), profiles: [],
    allowed: false,
    travellers: [{ label: 'Adult', childAge: null, profile: { start: '07:45', end, dayPrice: 100 },
      outbound: [work], inbound: [{ place: 'home' }] }],
    ground: { taxis: [], car: { label: 'Own car', outMinutes: null, backMinutes: null, kilometres: null,
      consumption: null, unitPrice: null, parkingArea: 'P4', parkingQuote: null } },
  }, new AbortController().signal);
  const [accepted] = await run('17:00');
  expect(accepted.chain).toMatchObject({ finOut: 'Adult · Test workplace', lost: 0, estimate: null });
  const [rejected] = await run('17:30');
  expect(rejected.chain).toBeNull();
});
