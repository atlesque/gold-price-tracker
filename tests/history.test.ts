import { afterEach, describe, expect, it, vi } from 'vitest';
import { brusselsDate } from '../shared/history';
import { HistoryCache, parseHistory } from '../worker/history';
import type { PriceResult } from '../shared/quote';
import { initComparison, priceChange } from '../src/comparison';

const now = Date.parse('2026-12-27T20:00:00Z');
const samples = [
  [1797721200000, 109950.7306527224],
  [1795734000000, 107369.02570326159],
  [1766790000000, 123833.42302105596],
];

describe('historical gold references', () => {
  it('uses the Brussels date of GOLD.DE timestamps and rounds EUR/kg to cents', () => {
    expect(parseHistory(samples, '2026-12-27').references).toEqual({
      week: { price: 109950.73, date: '2026-12-20' },
      month: { price: 107369.03, date: '2026-11-27' },
      year: { price: 123833.42, date: '2025-12-27' },
    });
  });
  it('clamps previous months and leap days to the last valid date', () => {
    const prices = [[Date.parse('2024-02-29'), 61000], [Date.parse('2023-02-28'), 56000]];
    expect(parseHistory(prices, '2024-03-31').references.month?.date).toBe('2024-02-29');
    expect(parseHistory(prices, '2024-02-29').references.year?.date).toBe('2023-02-28');
  });
  it('uses calendar days across a daylight saving transition', () => {
    const date = brusselsDate(Date.parse('2026-03-29T22:10Z'));
    expect(date).toBe('2026-03-30');
    expect(parseHistory([[Date.parse('2026-03-22T23:00Z'), 123000]], date).references.week?.date).toBe('2026-03-23');
  });
  it('only falls back to a recent preceding price, never a later or invalid quote', () => {
    const history = parseHistory([
      [Date.parse('2026-12-18'), 109000], [Date.parse('2026-12-21'), 110000],
      [Date.parse('2026-12-17'), 105000], [Date.parse('2026-11-20'), 101000],
      [Date.parse('2026-12-20'), 0], null, ['invalid', 90000],
    ], '2026-12-27');
    expect(history.references).toEqual({ week: { date: '2026-12-18', price: 109000 }, month: null, year: null });
    expect(() => parseHistory([], '2026-12-27')).toThrow();
  });
});

afterEach(() => vi.unstubAllGlobals());
describe('daily history cache', () => {
  function storage() {
    const values = new Map<string, unknown>();
    return {
      get: <T>(key: string) => values.get(key) as T | undefined,
      put: (key: string, value: unknown) => { values.set(key, value); },
    };
  }
  it('shares one request across visitors and restarts, then rolls over at Brussels midnight', async () => {
    const fetch = vi.fn(async () => Response.json(samples));
    vi.stubGlobal('fetch', fetch);
    const store = storage();
    const cache = new HistoryCache(store);
    const results = await Promise.all(Array.from({ length: 10 }, () => cache.get(now)));
    expect(results.every(result => result?.references.week?.price === 109950.73)).toBe(true);
    await new HistoryCache(store).get(now + 60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await cache.get(Date.parse('2026-12-27T23:00Z')))?.asOf).toBe('2026-12-28');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('persists a cooldown after failure and recovers on demand', async () => {
    const fetch = vi.fn(async () => Response.json(samples)).mockResolvedValueOnce(new Response('offline', { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const store = storage();
    expect(await new HistoryCache(store).get(now)).toBeNull();
    expect(await new HistoryCache(store).get(now + 59_999)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await new HistoryCache(store).get(now + 60_000))?.asOf).toBe('2026-12-27');
  });
});

describe('price change display', () => {
  it('switches periods locally and keeps the selected period across quote updates', async () => {
    const fetch = vi.fn(async () => Response.json(parseHistory(samples, '2026-12-27')));
    vi.stubGlobal('fetch', fetch);
    const input = { value: 'week' };
    const periods = Object.assign(new EventTarget(), { querySelector: () => input });
    const output = { dataset: {}, textContent: '', title: '', setAttribute: vi.fn(), removeAttribute: vi.fn() };
    const update = initComparison(output as unknown as HTMLElement, periods as unknown as HTMLElement);
    const quote = (price: number) => ({ serverTime: new Date(now).toISOString(), quote: { price } } as PriceResult);
    await update(quote(109055.33));
    expect(output.textContent).toBe('−0,81%  ·  −€895,40');
    input.value = 'month';
    periods.dispatchEvent(new Event('change'));
    expect(output.textContent).toBe('+1,57%  ·  +€1.686,30');
    input.value = 'year';
    periods.dispatchEvent(new Event('change'));
    expect(output.title).toContain('27 Dec 2025');
    expect(output.textContent).toContain('−€14.778,09');
    await update(quote(123833.42));
    expect(output.textContent).toBe('0,00%  ·  €0,00');
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockRejectedValueOnce(new Error('offline'));
    await update({ ...quote(120000), serverTime: '2026-12-28T07:00:00Z' });
    expect(output.textContent).toBe('Change unavailable');
    expect(output.dataset).not.toHaveProperty('direction');
  });

  it('shows signed changes relative to the historical price', () => {
    expect(priceChange(109055.33, 109950.73)).toEqual({ direction: 'down', text: '−0,81%  ·  −€895,40' });
    expect(priceChange(109055.33, 107369.03)).toEqual({ direction: 'up', text: '+1,57%  ·  +€1.686,30' });
    expect(priceChange(109055.33, 109055.33)).toEqual({ direction: 'flat', text: '0,00%  ·  €0,00' });
  });
});

describe('Pages history during independent Worker deployments', () => {
  it('caches a direct lookup when the deployed Worker lacks getHistory', async () => {
    const { onRequest } = await import('../functions/api/history');
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
    const cache = { match: vi.fn(), put: vi.fn().mockResolvedValue(undefined) };
    const fetch = vi.fn(async () => Response.json(samples));
    vi.stubGlobal('caches', { open: async () => cache });
    vi.stubGlobal('fetch', fetch);
    const context = {
      request: new Request('https://gold.atlesque.dev/api/history'),
      env: { GOLD_CACHE: { getByName: () => ({}) } },
      waitUntil: vi.fn(),
    } as unknown as Parameters<typeof onRequest>[0];
    try {
      const expected = parseHistory(samples, '2026-12-27');
      const first = await onRequest(context);
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual(expected);
      cache.match.mockResolvedValueOnce(cache.put.mock.calls[0][1]);
      expect(await (await onRequest(context)).json()).toEqual(expected);
      expect(fetch).toHaveBeenCalledTimes(1);
      fetch.mockRejectedValueOnce(new Error('offline'));
      const unavailable = await onRequest(context);
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toBeNull();
    } finally { nowSpy.mockRestore(); }
  });
});
