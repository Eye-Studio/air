import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_BYTES = 4 * 1024 * 1024;

/** Exact paths exercised by web shader checklist host code; no directory scan. */
export const WEB_SHADER_CHECKLIST_SOURCE_PATHS = Object.freeze([
  'env/browser/app.js',
  'env/browser/modules.mjs',
  'env/browser/progressive-core-status.mjs',
  'styles.css',
]);

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function normalizeCrlfToLf(bytes) {
  return Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}

export function committedBlobMatch(served, gitBlob) {
  if (Buffer.compare(served, gitBlob) === 0) return 'raw';
  if (Buffer.compare(normalizeCrlfToLf(served), gitBlob) === 0) return 'crlf-normalized';
  return null;
}

export function parseLoopbackShaderChecklistOrigin(address) {
  const base = new URL(address);
  if ((base.protocol !== 'http:' && base.protocol !== 'https:') || base.username || base.password) {
    throw new Error('Supply a loopback HTTP(S) origin without credentials, query or fragment');
  }
  if (base.search || base.hash) throw new Error('Origin must not include query or fragment');
  if (!LOOPBACK_HOSTS.has(base.hostname)) {
    throw new Error('Origin must be loopback (localhost, 127.0.0.1 or [::1])');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return base;
}

export function readShaderChecklistGitBlob(revision, repoPath, { cwd = repoRoot } = {}) {
  return execFileSync('git', ['show', `${revision}:${repoPath}`], {
    cwd, maxBuffer: MAX_BYTES, windowsHide: true,
  });
}

async function getBytes(url, limit, fetcher, timeoutMs) {
  const response = await fetcher(url, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${url.pathname}: HTTP ${response.status}`);
  }
  if (!response.body) throw new Error(`${url.pathname}: empty response body`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`${url.pathname}: response too large`);
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

export async function verifyWebShaderChecklistPreflight(address, expectedRevision, {
  fetcher = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, readBlob = readShaderChecklistGitBlob, cwd = repoRoot,
} = {}) {
  if (!/^[0-9a-f]{40}$/i.test(expectedRevision)) {
    throw new Error('Expected revision must be a full Git SHA');
  }
  const base = parseLoopbackShaderChecklistOrigin(address);
  const revision = expectedRevision.toLowerCase();
  const assets = [];
  for (const repoPath of WEB_SHADER_CHECKLIST_SOURCE_PATHS) {
    let gitBlob;
    try {
      gitBlob = readBlob(revision, repoPath, { cwd });
    } catch {
      throw new Error(`Committed blob unavailable: ${revision}:${repoPath}`);
    }
    if (gitBlob.length > MAX_BYTES) throw new Error(`${repoPath}: committed blob too large`);
    const url = new URL(repoPath.split('/').map(encodeURIComponent).join('/'), base);
    const served = await getBytes(url, MAX_BYTES, fetcher, timeoutMs);
    const match = committedBlobMatch(served, gitBlob);
    if (!match) {
      throw new Error(`${repoPath}: served bytes do not match ${revision} (stale or drifted source)`);
    }
    assets.push({
      path: repoPath,
      bytes: served.length,
      gitBytes: gitBlob.length,
      match,
      sha256: createHash('sha256').update(gitBlob).digest('hex'),
    });
  }
  return Object.freeze({
    schema: 'air-web-shader-checklist-preflight-v1',
    origin: base.href,
    revision,
    assets,
    scope: 'Loopback GET fidelity for four shader-checklist host sources vs committed blobs; CRLF→LF normalization only; not browser layout, WebGPU, or build acceptance',
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  verifyWebShaderChecklistPreflight(process.argv[2], process.argv[3])
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}