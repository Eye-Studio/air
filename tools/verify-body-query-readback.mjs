import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
export function verifyBodyQueryReadback(record, buffers) {
  const { queryCount: count, referenceRecords: records, artifacts } = record;
  check(Number.isInteger(count) && count > 0 && count <= 65536 && Number.isInteger(records)
    && records >= count && records <= 65536 && Array.isArray(artifacts), 'Bounded readback counts required');
  const sizes = { 'queries.bin': count * 32, 'ray-indices.bin': count * 4,
    'queued-roots.bin': count * 4, 'reference-roots.bin': records * 12 * 4,
    'changed-roots.bin': count * 4, 'omitted-roots.bin': count * 4 };
  check(artifacts.length === 6 && new Set(artifacts.map(a => a.name)).size === 6, 'Exact artifact manifest required');
  for (const [name, size] of Object.entries(sizes)) {
    const entry = artifacts.find(a => a.name === name), bytes = buffers[name];
    check(entry?.bytes === size && Buffer.isBuffer(bytes) && bytes.length === size && entry.sha256 === sha(bytes), 'Artifact extent/hash mismatch');
  }
  const reference = buffers['reference-roots.bin'], indices = buffers['ray-indices.bin'];
  const selected = [], used = new Set(); let previous = -1;
  for (let i = 0; i < count; i++) {
    const index = indices.readUInt32LE(i * 4);
    check(index < records && index > previous, 'Strict ordered in-bounds ray indices required');
    previous = index; used.add(index); selected.push(reference.subarray(index * 4, index * 4 + 4));
  }
  const expected = Buffer.concat(selected), actual = buffers['queued-roots.bin'];
  let finite = 0, positive = 0, changedMisses = 0, poison = 0, referenceBoundsErrors = 0;
  for (let i = 0; i < count; i++) {
    if (Number.isFinite(actual.readFloatLE(i * 4))) finite++;
    if (actual.readFloatLE(i * 4) > 0) positive++;
    if (buffers['changed-roots.bin'].readFloatLE(i * 4) === -1) changedMisses++;
    if (buffers['omitted-roots.bin'].readUInt32LE(i * 4) === 0x7fc0a111) poison++;
  }
  for (let index = 0; index < records * 12; index++) {
    if (index < records && !used.has(index) && reference.readFloatLE(index * 4) !== -2) referenceBoundsErrors++;
    if (index >= records && reference.readUInt32LE(index * 4) !== 0x7fc0a111) referenceBoundsErrors++;
  }
  return { valid: record.ok === true && Array.isArray(record.errors) && record.errors.length === 0 && actual.equals(expected)
    && finite === count && positive > 0 && changedMisses === count && poison === count && referenceBoundsErrors === 0,
    queryCount: count, bitIdentical: actual.equals(expected), finite, positive, changedMisses, poison,
    referenceBoundsErrors, selectedReferenceSHA256: sha(expected), actualSHA256: sha(actual),
    evidence: 'Offline consistency of retained readbacks; not GPU attestation, scene image or performance acceptance.' };
}

async function readBounded(path, limit) {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat(); check(stat.isFile() && stat.size <= limit, 'Bounded artifact file required');
    const bytes = Buffer.alloc(stat.size); let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      check(bytesRead > 0, 'Truncated artifact'); offset += bytesRead;
    }
    return bytes;
  } finally { await handle.close(); }
}
export async function verifyBodyQueryDirectory(directory) {
  const log = new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(join(directory, 'stdout.log'), 1024 * 1024));
  const rows = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
  check(rows.length === 2 && rows[0].event === 'provenance' && rows[0].sourceMode === 'body-query-runtime-qa'
    && rows[1].sourceMode === 'body-query-runtime-qa' && rows[1].artifacts?.length === 6, 'Numerical QA records required');
  const buffers = {};
  for (const name of ['queries.bin', 'ray-indices.bin', 'queued-roots.bin', 'reference-roots.bin', 'changed-roots.bin', 'omitted-roots.bin']) {
    try { buffers[name] = await readBounded(join(directory, name), 32 * 1024 * 1024); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      buffers[name] = gunzipSync(await readBounded(join(directory, name + '.gz'), 32 * 1024 * 1024), { maxOutputLength: 32 * 1024 * 1024 });
    }
  }
  return verifyBodyQueryReadback(rows[1], buffers);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  check(process.argv.length === 3, 'Usage: ARTIFACT_DIRECTORY');
  const report = await verifyBodyQueryDirectory(process.argv[2]);
  console.log(JSON.stringify(report)); if (!report.valid) process.exitCode = 1;
}
