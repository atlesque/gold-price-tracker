import { DurableObject } from 'cloudflare:workers';
import { QuoteCache, type CacheState } from './cache';
import { fetchFastestQuote } from './sources';
import { HistoryCache } from './history';
export class GoldCache extends DurableObject<Env> {
  private cache: QuoteCache;
  private history: HistoryCache;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.history = new HistoryCache(ctx.storage.kv);
    // SQL is synchronous: checking state and reserving a refresh cannot interleave.
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS cache (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)');
    this.cache = new QuoteCache({
      read: () => {
        const row = ctx.storage.sql.exec<{ value: string }>('SELECT value FROM cache WHERE id = 1').toArray()[0];
        return row ? JSON.parse(row.value) as CacheState : { quote: null, nextAttemptAt: 0 };
      },
      write: state => { ctx.storage.sql.exec('INSERT OR REPLACE INTO cache (id, value) VALUES (1, ?)', JSON.stringify(state)); },
    }, fetchFastestQuote);
  }
  async getPrice() { return this.cache.get(); }
  async getHistory() { return this.history.get(); }
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path !== '/api/price' && path !== '/api/history') return new Response('Not found', { status: 404 });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
    const cache = env.GOLD_CACHE.getByName('gold-eur-kg-v1');
    if (path === '/api/history') {
      const history = await cache.getHistory();
      return Response.json(history, { status: history ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const result = await cache.getPrice();
    return Response.json(result, { status: result.unavailable ? 503 : 200, headers: { 'Cache-Control': 'no-store' } });
  },
} satisfies ExportedHandler<Env>;
