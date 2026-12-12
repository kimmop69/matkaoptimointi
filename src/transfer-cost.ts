import { Temporal } from '@js-temporal/polyfill';

export const parkingAreas = ['P1', 'P2', 'P3', 'P4', 'P5'] as const;
export type ParkingArea = typeof parkingAreas[number];

const dailyPrices: Record<ParkingArea, number[]> = {
  P1: [52, 102, 152, 168, 184, 200, 217],
  P2: [37, 73, 109, 121, 133, 145, 157],
  P3: [29, 57, 84, 86, 87, 88, 89],
  P4: [15, 30, 45, 49, 51, 53, 55],
  P5: [32, 63, 90, 93, 95, 97, 99],
};
export const parkingSource = 'https://www.finavia.fi/fi/lentoasemat/helsinki-vantaa/pysakointi/ilman-ennakkovarausta?navref=main';

export function nonNegative(value: string): number | null {
  const clean = value.trim().replace(',', '.');
  if (!/^\d{1,5}(\.\d{1,3})?$/.test(clean)) return null;
  return Number(clean);
}

export function parkingDuration(entry: string, exit: string): number | null {
  try {
    const instant = (local: string) => Temporal.PlainDateTime.from(local)
      .toZonedDateTime('Europe/Helsinki', { disambiguation: 'reject' }).epochMilliseconds;
    const length = instant(exit) - instant(entry);
    return length > 0 ? Math.ceil(length / 86_400_000) : null;
  } catch {
    return null;
  }
}

export function parkingPrice(area: ParkingArea, days: number | null): number | null {
  return days === null ? null : dailyPrices[area][days - 1] ?? null;
}

export function roundTrip(outbound: number | null, inbound: number | null): number | null {
  return outbound === null || inbound === null ? null : Math.round((outbound + inbound) * 100) / 100;
}

export function drivingCost(km: number | null, consumption: number | null, unitPrice: number | null): number | null {
  if (km === null || consumption === null || unitPrice === null) return null;
  return Math.round(km * consumption * unitPrice) / 100;
}
