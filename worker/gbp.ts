import type { GbpRate } from '../src/gbp';

export const ecbDailyFeed = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

export function parseGbpRate(xml: string): GbpRate | null {
  const date = xml.match(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>/)?.[1];
  const gbpPerEuro = Number(xml.match(/<Cube\s+currency=['"]GBP['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/)?.[1]);
  return date && gbpPerEuro > 0 && Number.isFinite(gbpPerEuro) ? { date, eurPerGbp: 1 / gbpPerEuro } : null;
}

export async function fetchGbpRate(upstream: typeof fetch): Promise<GbpRate | null> {
  const response = await upstream(ecbDailyFeed, {
    headers: { Accept: 'application/xml, text/xml' },
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  return response.ok ? parseGbpRate(await response.text()) : null;
}
