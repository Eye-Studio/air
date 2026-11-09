import { open } from 'node:fs/promises';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const compressible = new Set(['.airdem', '.fbx', '.js', '.mjs', '.css', '.json', '.wasm', '.html', '.svg']);

function acceptsGzip(header = '') {
  const qualities = new Map();
  for (const part of String(header).split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    let q = 1;
    for (const param of params) {
      if (!/^\s*q\s*=/.test(param)) continue;
      const value = param.slice(param.indexOf('=') + 1).trim();
      q = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value) ? Number(value) : 0;
    }
    qualities.set(name, qualities.has(name) ? Math.min(q, qualities.get(name)) : q);
  }
  return (qualities.get('gzip') ?? qualities.get('*') ?? 0) > 0;
}

function notModified(req, etag, mtime) {
  const tags = req.headers['if-none-match'];
  if (tags !== undefined) {
    return String(tags).split(',').some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag.replace(/^W\//, ''));
  }
  const since = Date.parse(req.headers['if-modified-since']);
  return Number.isFinite(since) && Math.floor(mtime / 1000) * 1000 <= since;
}

/** Metadata validators avoid reading/hashing large assets. One opened file is
 * owned until HEAD/304 completion or the entire (possibly aborted) pipeline. */
export async function respondStaticFile(req, res, path, { contentType = 'application/octet-stream' } = {}) {
  let file;
  const abort = new AbortController();
  const disconnected = () => { if (!res.writableFinished) abort.abort(); };
  req.on('aborted', disconnected);
  res.on('close', disconnected);
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Length': 0, 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }
    file = await open(path, 'r');
    const stat = await file.stat();
    if (res.destroyed || req.aborted) return;
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Length': 0, 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }
    const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}-${stat.ctimeMs.toString(16)}"`;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', stat.mtime.toUTCString());
    res.setHeader('Vary', 'Accept-Encoding');
    if (notModified(req, etag, stat.mtimeMs)) {
      res.writeHead(304);
      res.end();
      return;
    }
    // HEAD describes the same selected representation as GET, without reading
    // the file to calculate a compressed length.
    const gzip = compressible.has(extname(path).toLowerCase()) && acceptsGzip(req.headers['accept-encoding']);
    if (gzip) res.setHeader('Content-Encoding', 'gzip');
    else res.setHeader('Content-Length', stat.size);
    res.statusCode = 200;
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const input = file.createReadStream({ autoClose: false });
    if (gzip) await pipeline(input, createGzip(), res, { signal: abort.signal });
    else await pipeline(input, res, { signal: abort.signal });
  } catch (error) {
    if (abort.signal.aborted || res.destroyed) return;
    if (res.headersSent) res.destroy(error);
    else {
      for (const header of ['Content-Encoding', 'Content-Length', 'ETag', 'Last-Modified']) res.removeHeader(header);
      res.writeHead(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500,
        { 'Content-Length': 0, 'Cache-Control': 'no-cache' });
      res.end();
    }
  } finally {
    req.off('aborted', disconnected);
    res.off('close', disconnected);
    await file?.close().catch(() => {});
  }
}
