import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve, relative, isAbsolute } from 'node:path';
import { createSharedPermanentDataJobs } from './permanent-data-jobs.mjs';
import { respondStaticFile } from './static-file-response.mjs';

const root = resolve(process.argv[2] || process.cwd());
const port = Number(process.argv[3] || 4173);
const host = process.argv[4] || '127.0.0.1';
const pfx = process.env.AIR_TLS_PFX;
let detailHandler = null;
let pointHandler = null;
let regionalHandler = null;
const dataJobs = createSharedPermanentDataJobs();
if (process.env.AIR_WORLD_POINT_ROOT) {
  const { createPointReliefStore } = await import('./point-relief-store.mjs');
  const { createPointReliefHandler } = await import('./point-relief-http.mjs');
  pointHandler = createPointReliefHandler(createPointReliefStore({ root: process.env.AIR_WORLD_POINT_ROOT,
    createJobs: ports => dataJobs.register('terrain', ports) }));
}
if (process.env.AIR_WORLD_DETAIL_ROOT) {
  const { createWorldDetailStore } = await import('./world-detail-store.mjs');
  const { createWorldDetailHandler } = await import('./world-detail-http.mjs');
  const { createDetailAdmission } = await import('./world-detail-admission.mjs');
  const root = process.env.AIR_WORLD_DETAIL_ROOT;
  const admission = createDetailAdmission({ root,
    maxStorageBytes: Number(process.env.AIR_WORLD_DETAIL_MAX_GIB || 8) * 1024 ** 3,
    maxPreparations: Number(process.env.AIR_WORLD_DETAIL_PREPARATIONS_PER_HOUR || 12) });
  detailHandler = createWorldDetailHandler(createWorldDetailStore({ root, admission,
    createJobs: ports => dataJobs.register('imagery', ports) }));
  regionalHandler = createWorldDetailHandler(createWorldDetailStore({ root: join(root, '_imagery', 'swissimage-v1'),
    provider: 'swissimage-v1', admission, createJobs: ports => dataJobs.register('swissimage', ports) }),
  { root: '/world-data/imagery-detail/swissimage-v1' });
}

const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.wasm', 'application/wasm'],
  ['.mp3', 'audio/mpeg'],
  ['.bin', 'application/octet-stream'],
  ['.fbx', 'application/octet-stream'],
  ['.airdem', 'application/octet-stream'],
  ['.ttf', 'font/ttf'],
]);

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function safePath(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent((urlPath || '/').split('?')[0]); }
  catch { return null; }
  const normalized = normalize(decoded).replace(/^([/\\])+/, '');
  const target = resolve(join(root, normalized || 'index.html'));
  const rel = relative(root, target);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  return target;
}

function resolveVendorJolt(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent((urlPath || '').split('?')[0]); }
  catch { return null; }
  const prefix = '/vendor/jolt-physics/';
  if (!decoded.startsWith(prefix)) return null;
  const rel = decoded.slice(prefix.length);
  // Only serve the published runtime; never resolve arbitrary traversal paths.
  if (!['dist/jolt-physics.wasm-compat.js', 'dist/jolt-physics.wasm-compat.d.ts'].includes(rel)) return null;
  const fromRoot = resolve(join(root, 'vendor', 'jolt-physics', rel));
  if (existsSync(fromRoot)) return fromRoot;
  const fromNm = resolve(join(root, 'node_modules', 'jolt-physics', rel));
  if (existsSync(fromNm)) return fromNm;
  return null;
}

const handler = async (req, res) => {
  if (pointHandler && await pointHandler(req, res)) return;
  if (detailHandler && await detailHandler(req, res)) return;
  if (regionalHandler && await regionalHandler(req, res)) return;
  const vendorJolt = resolveVendorJolt(req.url || '/');
  const filePath = vendorJolt || safePath(req.url || '/');
  if (!filePath) {
    send(res, 403, 'Forbidden');
    return;
  }
  let target = filePath;
  if (existsSync(target) && statSync(target).isDirectory()) {
    target = join(target, 'index.html');
  }
  if (!existsSync(target)) {
    send(res, 404, 'Not found');
    return;
  }
  const type = mimeTypes.get(extname(target).toLowerCase()) || 'application/octet-stream';
  await respondStaticFile(req, res, target, { contentType: type });
};
const hosts = [host];
if (process.env.AIR_LOCALHOST_ALIAS === '1' && !['127.0.0.1', 'localhost', '0.0.0.0', '::'].includes(host)) hosts.push('127.0.0.1');
const tls = pfx ? { pfx: readFileSync(pfx), passphrase: process.env.AIR_TLS_PASSWORD || '' } : null;
let openServers = hosts.length;
for (const address of hosts) {
  // Share one handler/data-job owner; a loopback listener must not duplicate
  // expensive geographic preparation or expose unrelated network interfaces.
  const server = tls ? createSecureServer(tls, handler) : createServer(handler);
  server.on('close', () => { if (--openServers === 0) dataJobs.dispose(); });
  server.listen(port, address, () => {
    console.log(`Static server: ${pfx ? 'https' : 'http'}://${address}:${port}/`);
  });
}
