import { readFile } from 'node:fs/promises';
import { POINT_RELIEF_HTTP_ROOT as ROOT, pointReliefRegion } from '../engine/terrain/point-relief-demand.mjs';
import { COPERNICUS_GLO30_NOTICE, COPERNICUS_GLO30_LICENSE_URL, COPERNICUS_GLO30_DISCLAIMER } from '../engine/terrain/copernicus-source.mjs';

export function createPointReliefHandler(store) {
  return async (req, res) => {
    const path = (req.url || '').split('?')[0];
    if (!path.startsWith(ROOT + '/')) return false;
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'X-Air-World-Data': '1', ...headers });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
    };
    if (!['GET', 'HEAD'].includes(req.method)) { send(405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' }); return true; }
    if (req.headers['sec-fetch-site'] === 'cross-site') { send(403, { error: 'Same-origin data endpoint' }); return true; }
    const match = path.slice(ROOT.length).match(/^\/regions\/16\/(\d{1,4})\/(\d{1,4})\.(json|bin)$/);
    if (!match) { send(400, { error: 'Invalid point relief address' }); return true; }
    const x = +match[1], y = +match[2];
    try {
      const plan = pointReliefRegion(x, y);
      if (path !== `${ROOT}/${plan.file.replace(/\.bin$/, '.' + match[3])}`) throw RangeError('Point relief canonical address');
      if (match[3] === 'json') {
        const state = req.method === 'HEAD' ? { status: await store.asset(x, y) ? 'ready' : 'absent', key: plan.key }
          : await store.request(x, y);
        const status = ['ready', 'unavailable'].includes(state.status) ? 200 : state.status === 'failed' ? 502
          : state.status === 'absent' ? 404 : state.status === 'busy' ? 429 : 202;
        send(status, state.status === 'failed' ? { status: 'failed', key: plan.key, root: ROOT,
          error: 'Point relief source unavailable; retain planetary parent' } : { ...state, root: ROOT,
          license: { url: COPERNICUS_GLO30_LICENSE_URL, notice: COPERNICUS_GLO30_NOTICE,
            disclaimer: COPERNICUS_GLO30_DISCLAIMER, endorsement: false } },
          status === 202 || status === 429 ? { 'Retry-After': '3' } : {});
      } else {
        const asset = await store.asset(x, y);
        if (!asset) send(404, { error: 'Point relief not prepared' });
        else {
          const etag = `"${asset.entry.sha256}"`, unchanged = req.headers['if-none-match'] === etag;
          res.writeHead(unchanged ? 304 : 200, { 'Content-Type': 'application/octet-stream',
            'Content-Length': asset.entry.bytes, 'Cache-Control': 'public, max-age=31536000, immutable',
            ETag: etag, 'X-Air-World-Data': '1', 'X-Content-Type-Options': 'nosniff' });
          res.end(req.method === 'HEAD' || unchanged ? undefined : await readFile(asset.path));
        }
      }
    } catch (error) {
      send(error instanceof RangeError ? 400 : 502,
        { error: error instanceof RangeError ? 'Invalid point relief address' : 'Point relief unavailable' });
    }
    return true;
  };
}
