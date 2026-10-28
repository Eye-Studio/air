import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pointReliefPlan, POINT_RELIEF_HTTP_ROOT as ROOT, POINT_RELIEF_REGION_RECIPE } from '../engine/terrain/point-relief-demand.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { COPERNICUS_GLO30_NOTICE, COPERNICUS_GLO30_DISCLAIMER, COPERNICUS_GLO30_LICENSE_URL } from '../engine/terrain/copernicus-source.mjs';
import { readPointReliefResponse } from '../engine/terrain/point-relief-loader.mjs';

const SHA = 'c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1';
export async function verifyPointReliefRelease(address, { prepare = false, fetcher = fetch,
  deadlineMs = 210000, pollMs = 3000 } = {}) {
  const base = new URL(address);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw Error('Point relief verifier requires an HTTPS origin');
  if (!Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 240000
    || !Number.isInteger(pollMs) || pollMs < 1 || pollMs > 3000) throw RangeError('Point relief verifier budget');
  const signal = AbortSignal.timeout(deadlineMs), plan = pointReliefPlan(23, 0);
  const request = async (path, method = 'GET') => {
    const response = await fetcher(new URL(ROOT + '/' + path, base), { method, signal, redirect: 'error', cache: 'no-store' });
    if (response.headers.get('x-air-world-data') !== '1') { await response.body?.cancel(); throw Error('Point relief service marker missing'); }
    return response;
  };
  const metadata = plan.file.replace(/\.bin$/, '.json');
  if (!prepare) {
    const head = await request(metadata, 'HEAD');
    await head.body?.cancel();
    if (![200, 404].includes(head.status)) throw Error(`Point relief probe HTTP ${head.status}`);
    return { address, status: 'ready', prepared: head.status === 200 };
  }
  let entry;
  for (;;) {
    signal.throwIfAborted(); const response = await request(metadata);
    if (![200, 202, 429].includes(response.status)) { await response.body?.cancel(); throw Error(`Point relief metadata HTTP ${response.status}`); }
    if (!response.headers.get('content-type')?.startsWith('application/json')) { await response.body?.cancel(); throw Error('Point relief metadata type'); }
    const state = JSON.parse(new TextDecoder().decode(await readPointReliefResponse(response, 16384)));
    if (state.root !== ROOT || state.key !== plan.key) throw Error('Point relief probe address mismatch');
    if (response.status === 200) {
      if (state.status !== 'ready' || state.license?.url !== COPERNICUS_GLO30_LICENSE_URL
        || state.license.notice !== COPERNICUS_GLO30_NOTICE || state.license.disclaimer !== COPERNICUS_GLO30_DISCLAIMER
        || state.license.endorsement !== false) throw Error('Point relief readiness/licence notice mismatch');
      entry = state.entry; break;
    }
    if (!['queued', 'checking', 'preparing', 'busy'].includes(state.status)) throw Error('Point relief pending state mismatch');
    await new Promise((resolveWait, reject) => {
      const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolveWait(); }, pollMs);
      signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
    });
  }
  if (entry?.key !== plan.key || entry.file !== plan.file || entry.recipe !== POINT_RELIEF_REGION_RECIPE
    || entry.status !== 'complete-point-region' || entry.version !== 1 || entry.width !== 513 || entry.height !== 513
    || entry.bytes !== 1052676 || entry.sha256 !== SHA) throw Error('Point relief probe receipt mismatch');
  const response = await request(plan.file);
  if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('application/octet-stream')) {
    await response.body?.cancel(); throw Error('Point relief probe binary response');
  }
  const bytes = await readPointReliefResponse(response, entry.bytes);
  if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== SHA) throw Error('Point relief probe binary integrity');
  const field = createPointHeightField(bytes, entry);
  if (field.minimum !== entry.minimum || field.maximum !== entry.maximum || field.step[0] !== 1 / 3600 || field.step[1] !== -1 / 3600
    || Math.abs(field.center[0] - plan.longitude) > 1 / 7190 || Math.abs(field.center[1] - plan.latitude) > 1 / 7190) throw Error('Point relief probe geometry mismatch');
  return { address, status: 'ready', prepared: true, key: plan.key, bytes: bytes.length, sha256: SHA,
    minimum: field.minimum, maximum: field.maximum };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await verifyPointReliefRelease(process.argv[2], { prepare: process.argv.includes('--prepare') })));
}
