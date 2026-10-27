import { createServer } from 'node:http';
import { mkdir, access, constants } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createWorldDetailStore } from './world-detail-store.mjs';
import { createDetailAdmission } from './world-detail-admission.mjs';
import { createWorldDetailHandler } from './world-detail-http.mjs';

/** Data-only listener; no static files, arbitrary paths, or render-loop work. */
export function createWorldDataServer(store) {
  const handle = createWorldDetailHandler(store);
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : '{"status":"ok"}');
        return;
      }
      if (await handle(req, res)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('Not found');
    } catch {
      if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('World data unavailable');
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  server.maxConnections = 64;
  server.keepAliveTimeout = 5000;
  server.on('close', () => store.dispose());
  return server;
}

export async function startWorldDataServer(env = process.env) {
  if (!env.AIR_WORLD_DETAIL_ROOT) throw Error('AIR_WORLD_DETAIL_ROOT is required for the owned permanent volume');
  const root = resolve(env.AIR_WORLD_DETAIL_ROOT);
  const port = Number(env.PORT || 8080), host = env.HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw RangeError('World data port');
  await mkdir(root, { recursive: true });
  await access(root, constants.R_OK | constants.W_OK);
  const admission = createDetailAdmission({ root,
    maxStorageBytes: Number(env.AIR_WORLD_DETAIL_MAX_GIB || 8) * 1024 ** 3,
    maxPreparations: Number(env.AIR_WORLD_DETAIL_PREPARATIONS_PER_HOUR || 12) });
  const store = createWorldDetailStore({ root, admission });
  const server = createWorldDataServer(store);
  await new Promise((resolveReady, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolveReady);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = await startWorldDataServer();
  console.log(`World data listener ready on ${server.address().port}`);
  const stop = () => {
    // The close handler disposes the store after the short HTTP requests settle.
    server.close();
    server.closeIdleConnections();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
