import { readFile } from 'node:fs/promises';

export const DETAIL_HTTP_ROOT = '/world-data/imagery-detail/worldcover-annual-v3';

/** Opt-in same-origin host adapter; keep disabled on public hosts without admission policy. */
export function createWorldDetailHandler(store, { root = DETAIL_HTTP_ROOT } = {}) {
  if (![DETAIL_HTTP_ROOT, '/world-data/imagery-detail/swissimage-v1'].includes(root)) throw RangeError('Detailed imagery HTTP root');
  return async function handle(req, res) {
    const path = (req.url || '').split('?')[0];
    if (!path.startsWith(root + '/')) return false;
    function send(status, value, headers = {}) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Air-World-Data': '1', ...headers });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(value));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' }); return true;
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      send(403, { error: 'Same-origin data endpoint' }); return true;
    }
    const match = path.slice(root.length).match(/^\/tiles\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.(json|png)$/);
    if (!match) { send(400, { error: 'Invalid detail address' }); return true; }
    const [, z, x, y, format] = match;
    try {
      if (format === 'json') {
        // HEAD is non-mutating: it must not start preparation.
        const state = req.method === 'HEAD'
          ? (await store.asset(+z, +x, +y) ? { status: 'ready' } : { status: 'absent' })
          : await store.request(+z, +x, +y);
        const status = state.status === 'ready' ? 200 : state.status === 'failed' ? 502
          : state.status === 'absent' ? 404 : state.status === 'busy' ? 429 : 202;
        const publicState = state.status === 'failed'
          ? { status: 'failed', key: state.key, error: 'Detailed imagery unavailable' } : state;
        send(status, { ...publicState, root },
          status === 202 || status === 429 ? { 'Retry-After': '3' } : {});
      } else {
        const asset = await store.asset(+z, +x, +y);
        if (!asset) send(404, { error: 'Detailed imagery not prepared' });
        else {
          const etag = `"${asset.entry.sha256}"`;
          res.writeHead(req.headers['if-none-match'] === etag ? 304 : 200,
            { 'Content-Type': 'image/png', 'Content-Length': asset.entry.bytes,
              'Cache-Control': 'public, max-age=31536000, immutable', ETag: etag,
              'X-Content-Type-Options': 'nosniff', 'X-Air-World-Data': '1' });
          res.end(req.method === 'HEAD' || req.headers['if-none-match'] === etag
            ? undefined : await readFile(asset.path));
        }
      }
    } catch (error) {
      // Do not expose filesystem paths or provider diagnostics to clients.
      send(error instanceof RangeError ? 400 : 502,
        { error: error instanceof RangeError ? error.message : 'Detailed imagery unavailable' });
    }
    return true;
  };
}
