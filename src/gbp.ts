import { nonNegative } from './transfer-cost';

export type GbpRate = { date: string; eurPerGbp: number };

export function ukFare(value: string) {
  const clean = value.trim();
  const pounds = clean.startsWith('£') || clean.endsWith('£');
  return {
    amount: nonNegative(pounds ? clean.replace(/^£|£$/g, '').trim() : clean),
    currency: pounds ? 'GBP' as const : 'EUR' as const,
  };
}

export function ukFareInEur(fare: ReturnType<typeof ukFare>, effectiveRate: number | null): number | null {
  const { amount, currency } = fare;
  if (amount === null || currency === 'EUR' || amount === 0) return amount;
  return effectiveRate === null ? null : Math.round(amount * effectiveRate * 100) / 100;
}

export function effectiveGbpRate(input: string, rate: GbpRate | null, fee: string): number | null {
  if (input.trim()) {
    // Decimal places are useful when entering the reciprocal of a quoted exchange rate.
    const normalized = input.trim().replace(',', '.');
    const value = Number(normalized);
    return /^\d{1,2}(\.\d{1,6})?$/.test(normalized) && value > 0 && value <= 10 ? value : null;
  }

  const percentage = nonNegative(fee);
  return rate && percentage !== null && percentage <= 100 ? rate.eurPerGbp * (1 + percentage / 100) : null;
}
