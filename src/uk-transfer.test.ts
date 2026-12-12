import { expect, it } from 'vitest';
import { travelineTime } from './uk-transfer';

it('calculates the earliest departure after landing and the terminal walk', () => {
  expect(travelineTime('outbound', '2027-01-18T10:05', 60, 20)).toBe('2027-01-18T11:25');
});

it('calculates the previous-day deadline and leaves ambiguous dates open', () => {
  expect(travelineTime('return', '2027-01-24T01:00', 120, 20)).toBe('2027-01-23T22:40');
  expect(travelineTime('return', '2027-10-31T01:30', 120, 20)).toBeNull();
  expect(travelineTime('return', '2027-01-24T01:00', 120, null)).toBeNull();
});
