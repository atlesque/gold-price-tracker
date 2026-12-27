export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  const result = await env.GOLD_CACHE.getByName('gold-eur-kg-v1').getHistory();
  return Response.json(result, { status: result ? 200 : 503, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
};
