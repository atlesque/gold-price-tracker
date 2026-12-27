import { brusselsDate, type PriceHistory } from '../../shared/history';
import { fetchHistory } from '../../worker/history';

// Pages can roll out before the separate GoldCache Worker supports getHistory().
async function edgeHistory(request: Request, waitUntil: (task: Promise<unknown>) => void) {
  const asOf = brusselsDate(Date.now());
  const key = new Request(new URL('/api/history?day=' + asOf, request.url));
  const cache = await caches.open('gold-history');
  const cached = await cache.match(key);
  if (cached) return cached.json() as Promise<PriceHistory | null>;

  const history = await fetchHistory(asOf).catch(error => {
    console.warn('Gold history feed unavailable', error);
    return null;
  });
  const ttl = history ? 86400 : 60;
  const response = Response.json(history, { headers: { 'Cache-Control': 'public, max-age=' + ttl } });
  waitUntil(cache.put(key, response));
  return history;
}

export const onRequest: PagesFunction<Env> = async context => {
  const { request, env } = context;
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  try {
    let history;
    try {
      history = await env.GOLD_CACHE.getByName('gold-eur-kg-v1').getHistory();
    } catch (error) {
      console.warn('GoldCache history RPC unavailable', error);
      history = await edgeHistory(request, task => context.waitUntil(task));
    }
    return Response.json(history, { status: history ? 200 : 503, headers });
  } catch (error) {
    console.error('Gold history unavailable', error);
    return Response.json(null, { status: 503, headers });
  }
};
