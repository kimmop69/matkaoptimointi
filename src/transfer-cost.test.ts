import { describe, expect, it } from 'vitest';
import { drivingCost, nonNegative, parkingDuration, parkingPrice, roundTrip } from './transfer-cost';

describe('airport transfer costs', () => {
  it('uses the posted rate for the selected area and charges the next day after 24 hours', () => {
    expect(parkingDuration('2026-12-15T10:00','2026-12-16T10:00')).toBe(1);
    const days = parkingDuration('2026-12-15T10:00','2026-12-16T10:01');
    expect(days).toBe(2);
    expect(parkingPrice('P4',days)).toBe(30);
    expect(parkingPrice('P3',days)).toBe(57);
    expect(parkingPrice('P4', 7)).toBe(55);
    expect(parkingPrice('P4', 8)).toBeNull();
    expect(parkingDuration('2026-12-15T10:00','2026-12-15T09:00')).toBeNull();
  });

  it('uses elapsed hours across Finnish clock changes', () => {
    expect(parkingDuration('2027-03-27T12:00','2027-03-28T12:00')).toBe(1);
    expect(parkingDuration('2027-10-30T12:00','2027-10-31T12:00')).toBe(2);
    expect(parkingDuration('2027-10-31T03:30','2027-10-31T12:00')).toBeNull();
  });

  it('calculates car energy and round trips while preserving unknown prices', () => {
    expect(drivingCost(40, 7, 2)).toBe(5.6);
    expect(roundTrip(drivingCost(40, 7, 2), 30)).toBe(35.6);
    expect(nonNegative('65,50')).toBe(65.5);
    expect(nonNegative('')).toBeNull();
    expect(nonNegative('-1')).toBeNull();
    expect(roundTrip(24, null)).toBeNull();
    expect(roundTrip(0, 0)).toBe(0);
  });
});
