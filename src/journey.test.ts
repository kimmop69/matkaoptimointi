import { describe, expect, it } from 'vitest';
import { checkJourney, doorToDoorMinutes, finnishAirportTimes, fastestPricedHsl, journeyCost, rankJourneys, timedFinnishLeg, type JourneyTimes } from './journey';
import type { Itinerary } from './model';

const times: JourneyTimes = {
  airportArrival: '2027-01-18T02:20', outboundFlight: '2027-01-18T05:30',
  ukLanding: '2027-01-18T10:00', ukTransferDeparture: '2027-01-18T11:30',
  destinationArrival: '2027-01-18T14:44', destinationDeparture: '2027-01-23T20:38',
  ukTransferArrival: '2027-01-24T00:46', returnFlight: '2027-01-24T05:50',
  finlandLanding: '2027-01-24T13:00', airportDeparture: '2027-01-24T14:10',
};

const itinerary: Itinerary = {
  legs: [], departure: '2027-01-18T01:01+02:00', arrival: '2027-01-18T02:18+02:00',
  durationMinutes: 77, changes: 1, walkingMetres: 450,
  fare: { status: 'published_tariff', amountEur: 9.20, zones: 'ABC', source: 'HSL' },
};

describe('door-to-door journey', () => {
  it('uses the two time zones, including an overnight UK transfer', () => {
    const checked = checkJourney(times, 180, 60);
    expect(checked).toMatchObject({ status: 'valid', buffers: [190, 90, 304, 70] });
    if (checked.status !== 'valid') throw new Error('Expected valid journey');
    expect(doorToDoorMinutes(itinerary, checked.destinationArrival, 'outbound')).toBe(943);
    expect(doorToDoorMinutes({ ...itinerary, arrival: '2027-01-24T15:14+02:00' }, checked.destinationDeparture, 'return')).toBe(996);
  });

  it('identifies short or missing margins and impossible or ambiguous dates', () => {
    expect(checkJourney(times, 180, 71)).toMatchObject({ status: 'short_buffer', short: [false, false, false, true] });
    expect(checkJourney(times, null, 60).status).toBe('missing_limits');
    expect(checkJourney({ ...times, ukTransferArrival: '' }, 180, 60).status).toBe('incomplete');
    expect(checkJourney({ ...times, ukTransferDeparture: '2027-01-18T09:00' }, 180, 60).status).toBe('invalid_order');
    expect(checkJourney({ ...times, ukLanding: '2026-10-25T01:30' }, 180, 60).status).toBe('invalid_time');
  });

  it('derives Finnish airport times, including an outbound cutoff on the previous day', () => {
    expect(finnishAirportTimes('2027-01-18T02:00', '2027-01-24T23:30', 180, 60)).toEqual({
      entry: '2027-01-17T23:00', exit: '2027-01-25T00:30',
    });
    expect(finnishAirportTimes('2027-01-18T02:00', '2027-01-24T23:30', null, 60)).toBeNull();
  });

  it('selects the shortest HSL itinerary among equally priced alternatives', () => {
    const faster = { ...itinerary, durationMinutes: 60 };
    const unknown: Itinerary = { ...itinerary, durationMinutes: 50, fare: { status: 'unknown', amountEur: null } };
    expect(fastestPricedHsl([itinerary, unknown, faster])).toBe(faster);
    expect(fastestPricedHsl([unknown])).toBeNull();
  });

  it('keeps unspecified costs out of the total and accepts an explicit zero', () => {
    expect(journeyCost([594, 0, 40, 35, 15.9])).toEqual({ subtotal: 684.9, total: 684.9 });
    expect(journeyCost([594, null, 40, 35, 15.9])).toEqual({ subtotal: 684.9, total: null });
    expect(journeyCost([null, null])).toEqual({ subtotal: null, total: null });
  });
});


it('separates cheapest, fastest and best value, keeping unknown costs and invalid chains out of price rankings', () => {
  const effort = { changes: 2, totalWalk: 500, longestWalk: 300 };
  const rows = [
    { id: 'cheap', whole: 100, minutes: 240, ...effort },
    { id: 'best', whole: 130, minutes: 140, ...effort },
    { id: 'more-changes', whole: 130, minutes: 140, ...effort, changes: 3 },
    { id: 'fast', whole: null, minutes: 100, ...effort },
    { id: 'invalid', whole: 40, minutes: null, ...effort },
  ];
  const ranking = rankJourneys(rows);
  expect([ranking.cheapest?.id, ranking.fastest?.id, ranking.balance?.id]).toEqual(['cheap', 'fast', 'best']);
});

it('anchors an entered taxi estimate on the correct side of the airport time', () => {
  const time = '2027-01-18T02:20';
  expect(timedFinnishLeg('Taxi', 20, time, 30, true)).toMatchObject({ departure: '2027-01-17T23:50:00Z', arrival: '2027-01-18T00:20:00Z' });
  expect(timedFinnishLeg('Taxi', 20, time, 30, false)).toMatchObject({ departure: '2027-01-18T00:20:00Z', arrival: '2027-01-18T00:50:00Z' });
  expect(timedFinnishLeg('Taxi', 20, time, null, false)).toBeNull();
});
