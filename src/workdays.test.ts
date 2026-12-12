import { Temporal } from '@js-temporal/polyfill';
import { expect, it } from 'vitest';
import { isWorkday, manualTransfer, paidLeaveDates, separateTransfers, workImpact, workImpacts } from './workdays';
import { rankJourneys, type FinnishLeg } from './journey';

const profile = { start: '07:45', end: '17:00', dayPrice: 200 };
const stamp = (value: string) => Temporal.PlainDateTime.from(value).toZonedDateTime('Europe/Helsinki').toInstant().toString();
const transfer = (departure: string, arrival: string): FinnishLeg => ({
  departure: stamp(departure), arrival: stamp(arrival), label: 'Transfer', cost: 10,
});
const workday = (day: string) => isWorkday(Temporal.PlainDate.from(day));

it('uses Finnish public holidays, weekends and July', () => {
  for (const date of ['2027-01-06', '2027-03-26', '2027-03-29', '2027-05-06', '2027-07-14', '2027-12-06', '2027-09-11']) {
    expect(workday(date), date).toBe(false);
  }
  expect(workday('2027-09-13')).toBe(true);
});

it('allows exactly one hour to go via home each way and charges earlier departures or later arrivals once per date', () => {
  const out = transfer('2027-09-17T18:00', '2027-09-17T18:30');
  const back = transfer('2027-09-20T05:30', '2027-09-20T06:45');
  expect(workImpact(out, back, profile)).toEqual({ unpaidDates: [], lostIncome: 0 });
  const early = transfer('2027-09-17T17:59', '2027-09-17T18:30');
  const late = transfer('2027-09-20T05:30', '2027-09-20T06:46');
  expect(workImpact(early, late, profile)).toEqual({
    unpaidDates: ['2027-09-17', '2027-09-20'], lostIncome: 400,
  });
  const sameDayOut = transfer('2027-09-17T06:30', '2027-09-17T07:30');
  const sameDayBack = transfer('2027-09-17T16:30', '2027-09-17T17:30');
  expect(workImpact(sameDayOut, sameDayBack, profile)?.unpaidDates).toEqual(['2027-09-17']);
});

it('includes days spent at the destination and leaves a missing day price unknown', () => {
  const out = transfer('2027-03-25T18:00', '2027-03-25T19:00');
  const back = transfer('2027-03-31T05:45', '2027-03-31T06:45');
  expect(workImpact(out, back, { ...profile, dayPrice: null })).toEqual({
    unpaidDates: ['2027-03-30'], lostIncome: null,
  });
});

it('keeps workplace transfers only on workdays and honours the airport time in each direction', () => {
  const out = transfer('2027-09-17T17:00', '2027-09-17T17:45');
  const back = transfer('2027-09-20T07:15', '2027-09-20T07:45');
  expect(workImpact(out, back, profile, 'work', 'work')?.lostIncome).toBe(0);
  expect(workImpact(transfer('2027-09-17T16:59', '2027-09-17T17:45'), back, profile, 'work', 'work')).toBeNull();
  expect(workImpact(out, transfer('2027-09-20T07:15', '2027-09-20T07:46'), profile, 'work', 'work')).toBeNull();
  expect(workImpact(transfer('2027-09-18T17:00', '2027-09-18T17:45'), back, profile, 'work', 'work')).toBeNull();
});

it('compares separate groups using the latest airport arrival, earliest terminal departure, and each group fare once', () => {
  const out = '2027-09-17T17:45';
  const back = '2027-09-20T07:15';
  const [direct] = separateTransfers([
    { profiles: [profile], outbound: manualTransfer('work', 'Work', 30, out, 45, true), inbound: manualTransfer('work', 'Work', 30, back, 30, false) },
    { profiles: [], outbound: manualTransfer('home', 'Home', 10, out, 90, true), inbound: manualTransfer('home', 'Home', 10, '2027-09-20T07:20', 55, false) },
  ]);
  expect(direct.outbound).toMatchObject({ departure: stamp('2027-09-17T16:15'), arrival: stamp(out) });
  expect(direct.inbound).toMatchObject({ departure: stamp(back), arrival: stamp('2027-09-20T08:15') });
  expect(direct.cost).toBe(80);
  const [worker] = direct.work;
  expect(worker.lostIncome).toBe(0);
  const effort = { minutes: 600, changes: 0, totalWalk: 0, longestWalk: 0 };
  expect(rankJourneys([
    { ...effort, name: 'Unpaid leave', whole: 350 + 200 },
    { ...effort, name: 'Direct', whole: 450 + worker.lostIncome! },
  ]).cheapest?.name).toBe('Direct');
});

it('applies paid leave separately to each adult and each date', () => {
  const out = transfer('2027-09-17T15:00', '2027-09-17T16:00');
  const back = transfer('2027-09-20T09:00', '2027-09-20T10:00');
  expect(workImpacts(out, back, [
    { ...profile, adult: 1, paidDates: new Set(['2027-09-17']) },
    { ...profile, adult: 2, dayPrice: 125, paidDates: new Set(['2027-09-20']) },
  ])).toEqual([
    { adult: 1, unpaidDates: ['2027-09-20'], lostIncome: 200 },
    { adult: 2, unpaidDates: ['2027-09-17'], lostIncome: 125 },
  ]);
  expect(workImpact(out, back, { ...profile, dayPrice: null, paidDates: new Set(['2027-09-17', '2027-09-20']) }))
    .toEqual({ unpaidDates: [], lostIncome: 0 });
});

it('offers paid-leave dates across the available transfer alternatives', () => {
  const out = transfer('2027-09-17T23:45', '2027-09-18T00:30');
  const back = transfer('2027-09-19T23:15', '2027-09-20T00:05');
  expect(paidLeaveDates('2027-09-18T00:30', '2027-09-19T23:15', [{ outbound: out, inbound: back }]))
    .toEqual(['2027-09-17', '2027-09-20']);
  expect(paidLeaveDates('2027-07-12T10:00', '2027-07-16T10:00', [])).toEqual([]);
});

it('checks different workplaces and a child’s custom address in the same trip', () => {
  const out = '2027-09-17T17:45';
  const back = '2027-09-20T07:15';
  const [trip] = separateTransfers([
    { profiles: [{ ...profile, adult: 1 }],
      outbound: manualTransfer('work', 'Work at address one', 20, out, 45, true),
      inbound: manualTransfer('work', 'Work at address one', 20, back, 30, false) },
    { profiles: [{ ...profile, adult: 2, end: '17:15', start: '08:00' }],
      outbound: manualTransfer('work', 'Work at address two', 30, out, 30, true),
      inbound: manualTransfer('work', 'Work at address two', 30, back, 45, false) },
    { profiles: [],
      outbound: manualTransfer('other', 'Childcare address', 10, out, 40, true),
      inbound: manualTransfer('home', 'Home', 10, back, 60, false) },
  ]);
  expect(trip.outbound.label).toContain('Work at address one / Work at address two / Childcare address');
  expect(trip.inbound.arrival).toBe(stamp('2027-09-20T08:15'));
  expect(trip.cost).toBe(120);
  expect(trip.work.map(({ adult, lostIncome }) => [adult, lostIncome])).toEqual([[1, 0], [2, 0]]);
});

it('uses the workday boundary directly at home for a remote worker', () => {
  const outbound = transfer('2027-03-05T17:05', '2027-03-05T18:00');
  const inbound = transfer('2027-03-07T18:00', '2027-03-07T19:00');
  const profile = { start: '07:45', end: '17:00', dayPrice: 300 };
  expect(workImpact(outbound, inbound, profile)?.lostIncome).toBe(300);
  expect(workImpact(outbound, inbound, { ...profile, homeCommuteMinutes: 0 })?.lostIncome).toBe(0);
});
