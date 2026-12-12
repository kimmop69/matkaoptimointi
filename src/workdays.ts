import { Temporal } from '@js-temporal/polyfill';
import { journeyCost, timedFinnishLeg, type FinnishLeg } from './journey';

const zone = 'Europe/Helsinki';
const fixedHolidays = ['01-01', '01-06', '05-01', '12-06', '12-25', '12-26'];

function easterSunday(year: number) {
  // Gregorian computus.
  const lunarCycle = year % 19;
  const century = Math.floor(year / 100);
  const yearInCentury = year % 100;
  const solar = Math.floor(century / 4);
  const lunar = Math.floor((century + 8) / 25);
  const correction = Math.floor((century - lunar + 1) / 3);
  const epact = (19 * lunarCycle + century - solar - correction + 15) % 30;
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(yearInCentury / 4) - epact - yearInCentury % 4) % 7;
  const adjustment = Math.floor((lunarCycle + 11 * epact + 22 * weekday) / 451);
  const date = epact + weekday - 7 * adjustment + 114;
  return Temporal.PlainDate.from({ year, month: Math.floor(date / 31), day: date % 31 + 1 });
}

export function isWorkday(date: Temporal.PlainDate) {
  if (date.dayOfWeek > 5 || date.month === 7 || fixedHolidays.includes(date.toString().slice(-5))) return false;
  const daysFromEaster = date.since(easterSunday(date.year), { largestUnit: 'day' }).days;
  return ![-2, 1, 39].includes(daysFromEaster);
}

export type Place = 'home' | 'work' | 'other';

export type WorkProfile = {
  start: string;
  end: string;
  dayPrice: number | null;
  homeCommuteMinutes?: number;
  otherOutboundMinutes?: number | null;
  otherInboundMinutes?: number | null;
  paidDates?: ReadonlySet<string>;
  adult?: number;
};

const localDate = (time: Temporal.Instant) => time.toZonedDateTimeISO(zone).toPlainDate();

export function workImpact(
  outbound: FinnishLeg, inbound: FinnishLeg, profile: WorkProfile, from: Place = 'home', to: Place = 'home',
) {
  const departure = Temporal.Instant.from(outbound.departure);
  const arrival = Temporal.Instant.from(inbound.arrival);
  const start = Temporal.PlainTime.from(profile.start);
  const end = Temporal.PlainTime.from(profile.end);
  if (Temporal.Instant.compare(departure, arrival) > 0 || Temporal.PlainTime.compare(start, end) >= 0) return null;

  const startOfWork = (day: Temporal.PlainDate) => day.toZonedDateTime({ timeZone: zone, plainTime: start }).toInstant();
  const endOfWork = (day: Temporal.PlainDate) => day.toZonedDateTime({ timeZone: zone, plainTime: end }).toInstant();
  const departureDate = localDate(departure);
  const arrivalDate = localDate(arrival);
  if (from === 'work' && (!isWorkday(departureDate) || Temporal.Instant.compare(departure, endOfWork(departureDate)) < 0)) return null;
  if (to === 'work' && (!isWorkday(arrivalDate) || Temporal.Instant.compare(arrival, startOfWork(arrivalDate)) > 0)) return null;

  const unavailableFrom = departure.subtract({ minutes: from === 'home' ? profile.homeCommuteMinutes ?? 60 : from === 'other' ? profile.otherOutboundMinutes ?? 0 : 0 });
  const unavailableUntil = arrival.add({ minutes: to === 'home' ? profile.homeCommuteMinutes ?? 60 : to === 'other' ? profile.otherInboundMinutes ?? 0 : 0 });
  const unpaidDates: string[] = [];
  const lastDay = localDate(unavailableUntil);
  for (let day = localDate(unavailableFrom); Temporal.PlainDate.compare(day, lastDay) <= 0; day = day.add({ days: 1 })) {
    const overlaps = Temporal.Instant.compare(unavailableFrom, endOfWork(day)) < 0 &&
      Temporal.Instant.compare(unavailableUntil, startOfWork(day)) > 0;
    const uncertain = (from === 'other' && profile.otherOutboundMinutes == null && day.equals(departureDate)) ||
      (to === 'other' && profile.otherInboundMinutes == null && day.equals(arrivalDate));
    if (isWorkday(day) && !profile.paidDates?.has(day.toString()) && (overlaps || uncertain)) unpaidDates.push(day.toString());
  }
  return {
    unpaidDates,
    ...(profile.adult === undefined ? {} : { adult: profile.adult }),
    lostIncome: unpaidDates.length === 0 ? 0 : profile.dayPrice === null ? null : unpaidDates.length * profile.dayPrice,
  };
}

export type WorkImpact = { adult?: number; unpaidDates: string[]; lostIncome: number | null };

export function workImpacts(
  outbound: FinnishLeg, inbound: FinnishLeg, profiles: WorkProfile[], from: Place = 'home', to: Place = 'home',
): WorkImpact[] | null {
  const impacts: WorkImpact[] = [];
  for (const profile of profiles) {
    const impact = workImpact(outbound, inbound, profile, from, to);
    if (!impact) return null;
    impacts.push(impact);
  }
  return impacts;
}

export function paidLeaveDates(entry: string, exit: string, pairs: readonly { outbound: FinnishLeg; inbound: FinnishLeg }[]) {
  if (!entry || !exit) return [];
  let first = Temporal.PlainDateTime.from(entry).toPlainDate();
  let last = Temporal.PlainDateTime.from(exit).toPlainDate();
  for (const pair of pairs) {
    const from = localDate(Temporal.Instant.from(pair.outbound.departure).subtract({ minutes: 60 }));
    const to = localDate(Temporal.Instant.from(pair.inbound.arrival).add({ minutes: 60 }));
    if (Temporal.PlainDate.compare(from, first) < 0) first = from;
    if (Temporal.PlainDate.compare(to, last) > 0) last = to;
  }
  const dates: string[] = [];
  for (let day = first; Temporal.PlainDate.compare(day, last) <= 0; day = day.add({ days: 1 })) {
    if (isWorkday(day)) dates.push(day.toString());
  }
  return dates;
}

export type TravellerTransfers = {
  profiles: WorkProfile[];
  outbound: TransferOption[];
  inbound: TransferOption[];
};

type TransferOption = { place: Place; leg: FinnishLeg };

export function manualTransfer(place: Place, label: string, cost: number | null, airportTime: string, minutes: number | null, outbound: boolean): TransferOption[] {
  const leg = timedFinnishLeg(label, cost, airportTime, minutes, outbound);
  return leg ? [{ place, leg }] : [];
}

function groupLeg(legs: FinnishLeg[]): FinnishLeg {
  const sorted = (times: string[]) => times.sort((a, b) => Temporal.Instant.compare(a, b));
  return {
    label: legs.map(leg => leg.label).join(' / '),
    departure: sorted(legs.map(leg => leg.departure))[0],
    arrival: sorted(legs.map(leg => leg.arrival))[legs.length - 1],
    cost: journeyCost(legs.map(leg => leg.cost)).total,
    ... (legs.some(leg => leg.fareComponents) ? { fareComponents: legs.flatMap(leg => leg.fareComponents ?? []) } : {}),
  };
}

export function separateTransfers(travellers: TravellerTransfers[],
  allowed?: (group: { out: FinnishLeg; back: FinnishLeg }[]) => boolean) {
  if (travellers.length === 0) return [];
  const choices = travellers.map(({ profiles, outbound, inbound }) => outbound.flatMap(out => inbound.flatMap(back => {
    const impacts = workImpacts(out.leg, back.leg, profiles, out.place, back.place);
    return impacts ? [{ out: out.leg, back: back.leg, returnPlace: back.place, impacts }] : [];
  })));
  const combinations = choices.reduce<(typeof choices[number])[]>((groups, options) =>
    groups.flatMap(group => options.map(option => [...group, option])), [[]]);
  return (allowed ? combinations.filter(allowed) : combinations).map(group => {
    const outbound = groupLeg(group.map(choice => choice.out));
    const inbound = groupLeg(group.map(choice => choice.back));
    return { outbound, inbound, returnPlace: group[0].returnPlace, cost: journeyCost([outbound.cost, inbound.cost]).total,
      work: group.flatMap(choice => choice.impacts) };
  });
}
