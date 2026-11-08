import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const pathOf = value => value instanceof URL ? fileURLToPath(value) : value;
function within(root, path) {
  const rel = relative(root, path);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw Error('Evidence path escapes allowed root');
}
const MAX_BYTES = 64 * 1024 ** 2;
function size(value) { if (!Number.isSafeInteger(value) || value < 0 || value > MAX_BYTES) throw RangeError('Evidence byte bound'); }
function hash(value) { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw TypeError('Evidence SHA256 required'); }

/** Authenticate retained raw/gzip artifacts and source snapshots. Sibling
 * archives are allowed ONLY inside the realpath-resolved evidence root. An
 * explicit alternative root is for trusted callers/tests, never index data. */
export async function createOpticalEvidenceReader(directory, { evidenceRoot = new URL('../../docs/evidence/', import.meta.url) } = {}) {
  directory = pathOf(directory); evidenceRoot = pathOf(evidenceRoot);
  if (typeof directory !== 'string' || !isAbsolute(directory) || typeof evidenceRoot !== 'string' || !isAbsolute(evidenceRoot))
    throw TypeError('Absolute evidence directory/root required');
  const root = await realpath(evidenceRoot), base = await realpath(directory); within(root, base);
  async function safeRead(file) {
    if (typeof file !== 'string' || !file || file.includes('\0') || isAbsolute(file) || /^[a-z][a-z0-9+.-]*:/i.test(file))
      throw TypeError('Relative evidence file required');
    const requested = resolve(base, file); within(root, requested);
    const resolved = await realpath(requested); within(root, resolved);
    const info = await stat(resolved); if (!info.isFile()) throw TypeError('Evidence file required'); size(info.size);
    return readFile(resolved);
  }
  const indexBytes = await safeRead('index.json'); size(indexBytes.length);
  const index = JSON.parse(indexBytes);
  if (!index || typeof index !== 'object' || Array.isArray(index) || !index.artifacts || typeof index.artifacts !== 'object' || Array.isArray(index.artifacts))
    throw TypeError('Evidence artifact index required');
  // Consumers cannot weaken subsequent checks by mutating returned metadata.
  function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
  freeze(index);
  async function readArtifact(name) {
    if (typeof name !== 'string' || !Object.hasOwn(index.artifacts, name)) throw Error('Missing evidence artifact');
    const pin = index.artifacts[name];
    size(pin?.storedBytes); size(pin?.bytes); hash(pin?.storedSha256); hash(pin?.sha256);
    if (typeof pin.compressed !== 'boolean') throw TypeError('Explicit evidence compression required');
    const stored = await safeRead(pin.file);
    if (stored.length !== pin.storedBytes || digest(stored) !== pin.storedSha256) throw Error('Stored evidence authentication failed');
    const bytes = pin.compressed ? gunzipSync(stored, { maxOutputLength: Math.max(1, pin.bytes) }) : stored;
    if (bytes.length !== pin.bytes || digest(bytes) !== pin.sha256) throw Error('Raw evidence authentication failed');
    return bytes;
  }
  async function readSource(path) {
    if (typeof path !== 'string' || !index.sources || !Object.hasOwn(index.sources, path)) throw Error('Missing evidence source');
    const pin = index.sources[path]; size(pin?.bytes); hash(pin?.sha256);
    const bytes = await safeRead(pin.file);
    if (bytes.length !== pin.bytes || digest(bytes) !== pin.sha256) throw Error('Evidence source authentication failed');
    return bytes;
  }
  return Object.freeze({ index, indexBytes: Buffer.from(indexBytes), readArtifact, readSource });
}
