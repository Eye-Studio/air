import { encodeSolarLeafWorkload, decodeSolarLeafWorkload } from './solar-leaf-workload.mjs';

const MIB = 1024 * 1024, TOTAL = 128 * MIB, HEADER = 96;
const MAGIC = [65, 73, 82, 65, 84, 77, 48, 49]; // AIRATM01
const POINT = 'after-specularLighting', SCOPE = 'atmosphere-body';
const NAMES = ['scratch', 'tile', 'uniforms', 'relief', 'prepare', 'expand', 'lighting', 'solar'];
const LIMITS = [32 * MIB, 16, 65536, 80 * MIB, 2 * MIB, 2 * MIB, 2 * MIB, 2 * MIB];
const typed = Object.getPrototypeOf(Uint8Array.prototype);
const lengthOf = Object.getOwnPropertyDescriptor(typed, 'length').get;
const bufferOf = Object.getOwnPropertyDescriptor(typed, 'buffer').get;
function own(object, key) {
  const d = object && Object.getOwnPropertyDescriptor(object, key);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Own data property required: ' + key);
  return d.value;
}
function shape(object, keys) {
  if (!object || typeof object !== 'object' || Reflect.ownKeys(object).length !== keys.length
      || keys.some(key => !Object.hasOwn(object, key))) throw TypeError('Atmosphere workload object shape');
}
function byteLength(bytes) {
  if (!(bytes instanceof Uint8Array) || !ArrayBuffer.isView(bytes)) throw TypeError('Uint8Array required');
  const buffer = bufferOf.call(bytes);
  if (typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer) {
    throw TypeError('Shared workload storage unsupported');
  }
  return lengthOf.call(bytes);
}
function copyBytes(bytes, length) {
  const copy = new Uint8Array(length);
  Uint8Array.prototype.set.call(copy, bytes);
  return copy;
}
// Snapshot only plain JSON data. The unchanged legacy codec remains responsible
// for its canonical metadata/section format, reserved keys and nested hashes.
function metadataSnapshot(input) {
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 16384 || depth > 16) throw RangeError('Metadata complexity');
    if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.length <= 65536) return value;
    if (!value || typeof value !== 'object') throw TypeError('Plain JSON metadata required');
    if (Array.isArray(value)) {
      const length = own(value, 'length');
      if (length > 8192 || Reflect.ownKeys(value).length !== length + 1) throw RangeError('Metadata array');
      return Object.freeze(Array.from({ length }, (_, i) => copy(own(value, i), depth + 1)));
    }
    const prototype = Object.getPrototypeOf(value), keys = Reflect.ownKeys(value);
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) throw TypeError('Metadata prototype');
    if (keys.length > 4096 || keys.some(key => typeof key !== 'string')) throw TypeError('Metadata keys');
    if (keys.some(key => ['__proto__', 'constructor', 'prototype'].includes(key)
      || depth === 0 && ['schema', 'version', 'sections'].includes(key))) throw TypeError('Reserved metadata key');
    return Object.freeze(Object.fromEntries(keys.map(key => [key, copy(own(value, key), depth + 1)])));
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw TypeError('Metadata object required');
  const result = copy(input, 0);
  if (new TextEncoder().encode(JSON.stringify(result)).length > 65536) throw RangeError('Metadata JSON budget');
  return result;
}
function generation(metadata, expected) {
  const version = own(metadata, 'terrainVersion');
  if (own(metadata, 'captureSchema') !== 2 || own(metadata, 'resourceScope') !== SCOPE
      || own(metadata, 'capturePoint') !== POINT || !Number.isInteger(version)
      || version < 0 || version > 0xffffffff || expected !== undefined && version !== expected) {
    throw RangeError('Atmosphere metadata/schema/terrain generation mismatch');
  }
  return version;
}
function terrainLength(length) {
  if (length < 4 || length > 16 * MIB || length % 4) throw RangeError('Terrain section budget/alignment');
}
async function digest(bytes) {
  if (!globalThis.crypto?.subtle) throw Error('crypto.subtle SHA-256 required');
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}
function equal(a, b) { return a.length === b.length && a.every((v, i) => v === b[i]); }

/** AIRATM01 wraps an unchanged AIRSLF01 packet plus exact binding16 bytes.
 * This adds one resource snapshot, not a claim of standalone Solar replay,
 * continuous numerical certification, GPU timing or production admission.
 */
export function snapshotAtmosphereWorkload(input) {
  shape(input, ['metadata', 'sections']);
  const metadata = metadataSnapshot(own(input, 'metadata')), version = generation(metadata);
  const sections = own(input, 'sections'); shape(sections, [...NAMES, 'terrain']);
  const inputs = [...NAMES, 'terrain'].map(name => own(sections, name));
  const lengths = inputs.map(byteLength); terrainLength(lengths[8]);
  for (let i = 0; i < NAMES.length; i++) {
    if (lengths[i] > LIMITS[i] || NAMES[i] === 'tile' && lengths[i] !== 16) throw RangeError('Legacy section budget: ' + NAMES[i]);
  }
  if (HEADER + 16 + lengths.reduce((a, b) => a + b, 0) > TOTAL) throw RangeError('Atmosphere total budget');
  const copies = inputs.map((bytes, i) => copyBytes(bytes, lengths[i]));
  return Object.freeze({ metadata, sections: Object.freeze(Object.fromEntries([...NAMES, 'terrain'].map((name, i) => [name, copies[i]]))) });
}

export async function encodeAtmosphereWorkload(input) {
  const { metadata, sections } = snapshotAtmosphereWorkload(input), version = generation(metadata);
  const legacy = Object.fromEntries(NAMES.map(name => [name, sections[name]]));
  const terrain = sections.terrain;
  const nested = await encodeSolarLeafWorkload({ metadata, sections: legacy });
  const total = HEADER + nested.length + terrain.length;
  if (nested.length < 16 || nested.length % 4 || total > TOTAL) throw RangeError('Atmosphere total/nested budget');
  const nestedHash = await digest(nested), terrainHash = await digest(terrain);
  const bytes = new Uint8Array(total), view = new DataView(bytes.buffer);
  bytes.set(MAGIC); view.setUint32(8, 1, true); view.setUint32(12, total, true);
  view.setUint32(16, nested.length, true); view.setUint32(20, terrain.length, true);
  view.setUint32(24, version, true); view.setUint32(28, 0, true);
  bytes.set(nestedHash, 32); bytes.set(terrainHash, 64);
  bytes.set(nested, HEADER); bytes.set(terrain, HEADER + nested.length);
  return bytes;
}

export async function decodeAtmosphereWorkload(input) {
  const length = byteLength(input);
  if (length < HEADER + 16 + 4 || length > TOTAL) throw RangeError('Atmosphere bytes/budget');
  const bytes = copyBytes(input, length), view = new DataView(bytes.buffer);
  if (!equal(bytes.subarray(0, 8), MAGIC)) throw Error('Atmosphere workload magic');
  if (view.getUint32(8, true) !== 1 || view.getUint32(28, true) !== 0) throw Error('Atmosphere version/reserved');
  const total = view.getUint32(12, true), nestedLength = view.getUint32(16, true);
  const terrainBytes = view.getUint32(20, true), version = view.getUint32(24, true);
  terrainLength(terrainBytes);
  if (total !== length || nestedLength < 16 || nestedLength % 4
      || HEADER + nestedLength + terrainBytes !== total) throw RangeError('Atmosphere header extent/alignment');
  const nestedBytes = bytes.slice(HEADER, HEADER + nestedLength), terrain = bytes.slice(HEADER + nestedLength);
  if (!equal(await digest(nestedBytes), bytes.subarray(32, 64))
      || !equal(await digest(terrain), bytes.subarray(64, 96))) throw Error('Atmosphere SHA-256 mismatch');
  const nested = await decodeSolarLeafWorkload(nestedBytes);
  generation(nested.metadata, version);
  return Object.freeze({ schema: 1, version: 1, capturePoint: POINT, resourceScope: SCOPE,
    metadata: nested.metadata, sections: Object.freeze({ ...nested.sections, terrain }) });
}
