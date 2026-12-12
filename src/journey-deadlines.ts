import { Temporal } from '@js-temporal/polyfill';

export type ReturnPlace = 'home' | 'work' | 'other' | 'either';
export const journeyInstant = (value: string, zone: string) => Temporal.PlainDateTime.from(value)
  .toZonedDateTime(zone, { disambiguation: 'reject' }).toInstant();

export function journeyDeadlines(destination: string, returning: string, place: ReturnPlace) {
  try {
    const destinationBy = destination ? journeyInstant(destination, 'Europe/London').epochMilliseconds : null;
    const returnBy = returning ? journeyInstant(returning, 'Europe/Helsinki').epochMilliseconds : null;
    if (destinationBy !== null && returnBy !== null && destinationBy >= returnBy) return null;
    return { destinationBy, returnBy, place };
  } catch {
    return null;
  }
}

type DeadlineStatus = 'met' | 'unchecked' | 'destination_late' | 'return_late' | 'wrong_place';

export function deadlineStatus(
  limits: ReturnType<typeof journeyDeadlines>, destinationArrival: number | null,
  returnArrival: number | null, returnPlace: Exclude<ReturnPlace, 'either'> | null,
): DeadlineStatus {
  if (!limits) return 'unchecked';
  if (limits.destinationBy !== null && destinationArrival !== null && destinationArrival > limits.destinationBy) return 'destination_late';
  if (limits.returnBy === null) return limits.destinationBy !== null && destinationArrival === null ? 'unchecked' : 'met';
  if (returnArrival !== null && returnArrival > limits.returnBy) return 'return_late';
  if (returnPlace !== null && limits.place !== 'either' && returnPlace !== limits.place) return 'wrong_place';
  return returnArrival === null || returnPlace === null || (limits.destinationBy !== null && destinationArrival === null)
    ? 'unchecked' : 'met';
}
