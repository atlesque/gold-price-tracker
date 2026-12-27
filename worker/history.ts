import { brusselsDate, type PriceHistory, type Reference } from '../shared/history';
import { boundedText, validPrice } from './sources';

// Include dates just beyond a year for leap years and missing trading days.
const historyUrl = 'https://www.gold.de/api/index.php?cur=e&em=g&zr=10j&stkl=kg&from=&to=&func=emk';
const dayMs = 86_400_000;

export function parseHistory(data: unknown, asOf: string): PriceHistory {
  if (!Array.isArray(data)) throw new Error('Invalid GOLD.DE history');
  const today = Date.parse(asOf);
  const prices = new Map<string, number>();
  for (const point of data) {
    if (!Array.isArray(point)) continue;
    const [time, price] = point;
    if (!Number.isFinite(time) || time < today - 375 * dayMs || time > today) continue;
    try { prices.set(brusselsDate(time), validPrice(price)); }
    catch { continue; }
  }

  // Do calendar arithmetic on date-only values, independent of DST.
  const [year, month, day] = asOf.split('-').map(Number);
  function monthsAgo(count: number) {
    const lastDay = new Date(Date.UTC(year, month - count, 0)).getUTCDate();
    return Date.UTC(year, month - 1 - count, Math.min(day, lastDay));
  }
  function lookup(target: number): Reference | null {
    for (let offset = 0; offset < 7; offset++) {
      const date = new Date(target - offset * dayMs).toISOString().slice(0, 10);
      const price = prices.get(date);
      if (price !== undefined) return { date, price };
    }
    return null;
  }
  const references = { week: lookup(today - 7 * dayMs), month: lookup(monthsAgo(1)), year: lookup(monthsAgo(12)) };
  if (!Object.values(references).some(Boolean)) throw new Error('No matching GOLD.DE prices');
  return { asOf, references };
}

export async function fetchHistory(asOf: string) {
  const signal = AbortSignal.timeout(9000);
  const response = await fetch(historyUrl, { signal, headers: { Accept: 'application/json' } });
  return parseHistory(JSON.parse(await boundedText(response, signal)), asOf);
}

export class HistoryCache {
  private pending?: Promise<PriceHistory | null>;
  constructor(private store: Pick<SyncKvStorage, 'get' | 'put'>) {}

  async get(now = Date.now()): Promise<PriceHistory | null> {
    const asOf = brusselsDate(now);
    const cached = this.store.get<PriceHistory>('history');
    if (cached?.asOf === asOf) return cached;
    if (this.pending) return this.pending;
    if (now < (this.store.get<number>('historyRetry') ?? 0)) return null;

    this.store.put('historyRetry', now + 60_000);
    this.pending = fetchHistory(asOf).then(history => {
      this.store.put('history', history);
      return history;
    }).catch(error => {
      console.warn('Gold history unavailable', error);
      return null;
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }
}
