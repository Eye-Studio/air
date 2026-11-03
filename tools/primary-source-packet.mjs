import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertOverviewReliefPacket, assertParentFineReliefPacket,
  assertPointPairReliefPacket } from '../engine/terrain/relief-source-capability.mjs';

const LIMIT = 64 * 1024 * 1024, HEADER_LIMIT = 256 * 1024;
const names = ['uniform', 'terrain', 'relief'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

/** Checksummed actual GPU source capture, not a complete render replay. */
export function readPrimarySourcePacket(input) {
  if (!(input instanceof Uint8Array) || input.byteLength < 12 || input.byteLength > LIMIT + HEADER_LIMIT + 12)
    throw Error('Primary source packet byte budget');
  const bytes = Uint8Array.from(input);
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== 'AIRPRI01') throw Error('Primary source packet magic');
  const headerSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  if (!headerSize || headerSize > HEADER_LIMIT || 12 + headerSize > bytes.length) throw Error('Primary source header extent');
  const metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(12, 12 + headerSize)));
  if (!Array.isArray(metadata.sections) || metadata.sections.length !== names.length) throw Error('Primary source sections');
  let offset = 0;
  const resources = {};
  for (let i = 0; i < names.length; i++) {
    const section = metadata.sections[i];
    if (section.name !== names[i] || section.offset !== offset || !Number.isSafeInteger(section.size)
      || section.size < 4 || section.size % 4 || offset + section.size > LIMIT
      || 12 + headerSize + offset + section.size > bytes.length || !/^[a-f0-9]{64}$/.test(section.sha256))
      throw Error('Primary source section extent/order');
    const data = bytes.slice(12 + headerSize + offset, 12 + headerSize + offset + section.size);
    if (hash(data) !== section.sha256) throw Error('Primary source section checksum: ' + section.name);
    resources[section.name] = data; offset += section.size;
  }
  if (12 + headerSize + offset !== bytes.length) throw Error('Primary source trailing bytes');
  if (resources.uniform.length !== 496 || !Array.isArray(metadata.view?.uniforms)
    || metadata.view.uniforms.length !== 124 || !metadata.view.uniforms.every(Number.isFinite))
    throw Error('Primary source uniform contract');
  const values = new Float32Array(metadata.view.uniforms);
  const actual = new DataView(resources.uniform.buffer, resources.uniform.byteOffset, resources.uniform.byteLength);
  const jsonSignedZeroLoss = [];
  if (metadata.uniformNegativeZeroWords !== undefined) {
    const indices = metadata.uniformNegativeZeroWords;
    if (!Array.isArray(indices) || new Set(indices).size !== indices.length
      || indices.some(i => !Number.isInteger(i) || i < 0 || i >= 124 || values[i] !== 0))
      throw Error('Primary source signed-zero metadata');
    for (const i of indices) values[i] = -0;
  }
  for (let i = 0; i < values.length; i++) {
    const gpu = actual.getFloat32(i * 4, true);
    if (Object.is(values[i], gpu)) continue;
    if (metadata.uniformNegativeZeroWords === undefined && values[i] === 0 && gpu === 0) jsonSignedZeroLoss.push(i);
    else throw Error('Primary source metadata/uniform mismatch');
  }
  return { metadata, resources, sha256: hash(bytes), jsonSignedZeroLoss };
}

/** Binding capacity is not logical packet length: only trim using known schema. */
export function inspectPrimaryRelief(packet) {
  const bytes = packet.resources.relief;
  const p = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const validIndex = n => Number.isSafeInteger(n) && n >= 0 && n < p.length;
  let end;
  if (p[0] === 1) end = p[9] === 0 ? 16 + p[2] * p[3] : p[9] + 602 * 602;
  else if (p[0] === 3 || p[0] === 4) {
    let descriptor = p[15];
    if (!validIndex(descriptor) || descriptor + 40 > p.length) throw Error('Primary relief descriptor extent');
    if (p[0] === 4) descriptor = p[descriptor + 37];
    if (!validIndex(descriptor) || descriptor + 40 > p.length) throw Error('Primary relief camera descriptor extent');
    end = descriptor + 40 + p[descriptor + 11] * p[descriptor + 15];
  } else throw Error('Primary relief logical schema unsupported: ' + p[0]);
  if (!Number.isSafeInteger(end) || end < 16 || end > p.length) throw Error('Primary relief logical extent');
  const logical = p.slice(0, end);
  const profile = logical[0] === 1
    ? (logical[9] === 0 ? assertOverviewReliefPacket(logical) : assertParentFineReliefPacket(logical))
    : assertPointPairReliefPacket(logical);
  return { profile, logical, logicalSha256: hash(new Uint8Array(logical.buffer)),
    allocatedBytes: bytes.length, logicalBytes: logical.byteLength, retainedTailBytes: bytes.length - logical.byteLength };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const packet = readPrimarySourcePacket(await readFile(process.argv[2]));
  const { logical, ...relief } = inspectPrimaryRelief(packet);
  console.log(JSON.stringify({ sha256: packet.sha256, jsonSignedZeroLoss: packet.jsonSignedZeroLoss, metadata: packet.metadata, relief }, null, 2));
}
