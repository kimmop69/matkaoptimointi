import { expect, it, vi } from 'vitest';
import { effectiveGbpRate, ukFare, ukFareInEur } from './gbp';
import { ecbDailyFeed, parseGbpRate } from '../worker/gbp';
import { handleSearch } from '../worker/index';

const xml = "<Cube time='2026-12-10'><Cube currency='USD' rate='1.0855'/><Cube currency='GBP' rate='0.83418'/></Cube>";

it('preserves the input currency and keeps unknown prices open', () => {
  expect(ukFare(' £37,40 ')).toEqual({ currency: 'GBP', amount: 37.4 });
  expect(ukFare('25.20 £')).toEqual({ currency: 'GBP', amount: 25.2 });
  expect(ukFareInEur(ukFare('25.20'), null)).toBe(25.2);
  expect(ukFareInEur(ukFare('£25.20'), null)).toBeNull();
  expect(ukFareInEur(ukFare('£0'), null)).toBe(0);
  expect(ukFareInEur(ukFare('£'), 1.2)).toBeNull();
});

it('calculates the effective rate only from a usable rate and explicit markup', () => {
  const rate = parseGbpRate(xml);
  expect(rate).toMatchObject({ date: '2026-12-10', eurPerGbp: 1 / 0.83418 });
  expect(effectiveGbpRate('', rate, '')).toBeNull();
  expect(ukFareInEur(ukFare('£37,40'), effectiveGbpRate('', rate, '2'))).toBe(45.73);
  expect(ukFareInEur(ukFare('£25.20'), effectiveGbpRate('1,21', rate, '2'))).toBe(30.49);
  expect(effectiveGbpRate('0', rate, '2')).toBeNull();
});

it('uses only the official ECB feed and handles unavailable data', async () => {
  const upstream = vi.fn<typeof fetch>(async () => new Response(xml));
  const req = new Request('https://app.example/api/rates/gbp');
  const response = await handleSearch(req, {}, upstream);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(parseGbpRate(xml));
  expect(upstream).toHaveBeenCalledWith(ecbDailyFeed, expect.objectContaining({ redirect: 'manual' }));
  upstream.mockResolvedValueOnce(new Response('<Cube />'));
  expect((await handleSearch(req, {}, upstream)).status).toBe(503);
});
