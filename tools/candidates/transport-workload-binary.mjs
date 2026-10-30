const MiB = 1024 * 1024;
const MAX_TOTAL = 128 * MiB, MAX_JSON = 64 * 1024;
const NAMES = ['scratch', 'tile', 'uniforms', 'relief', 'prepare', 'expand'];
const LIMITS = [32 * MiB, 16, 64 * 1024, 80 * MiB, 2 * MiB, 2 * MiB];
const MAGIC = [65, 73, 82, 82, 65, 89, 48, 49]; // AIRRAY01
const forbidden = key => ['__proto__', 'constructor', 'prototype'].includes(key);
const align = n => Math.ceil(n / 4) * 4;
const utf8 = new TextEncoder();

function data(object, key) {
  const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw TypeError('Expected own data property: ' + key);
  return descriptor.value;
}
function exactKeys(object, keys) {
  if (!object || typeof object !== 'object' || Reflect.ownKeys(object).length !== keys.length
    || keys.some(key => !Object.hasOwn(object, key))) throw TypeError('Unexpected object shape');
}
function metadataCopy(input) {
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 16384 || depth > 16) throw RangeError('Metadata complexity');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string' && value.length <= MAX_JSON) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (!value || typeof value !== 'object') throw TypeError('Metadata must be plain JSON');
    if (Array.isArray(value)) {
      if (value.length > 8192 || Reflect.ownKeys(value).length !== value.length + 1) throw RangeError('Metadata array');
      return Object.freeze(Array.from({ length: value.length }, (_, i) => copy(data(value, i), depth + 1)));
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) throw TypeError('Metadata object prototype');
    const keys = Reflect.ownKeys(value);
    if (keys.length > 4096) throw RangeError('Metadata object size');
    const out = {};
    for (const key of keys) {
      if (typeof key !== 'string' || forbidden(key) || depth === 0 && ['schema', 'version', 'sections'].includes(key)) {
        throw TypeError('Reserved metadata key');
      }
      out[key] = copy(data(value, key), depth + 1);
    }
    return Object.freeze(out);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw TypeError('Metadata object required');
  const result = copy(input, 0);
  if (utf8.encode(JSON.stringify(result)).byteLength > MAX_JSON) throw RangeError('Metadata JSON budget');
  return result;
}
function sectionLength(name, length) {
  const index = NAMES.indexOf(name);
  if (index < 0 || !Number.isSafeInteger(length) || length < 0 || length > LIMITS[index]
    || name === 'tile' && length !== 16) throw RangeError('Section budget: ' + name);
}
async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) throw Error('crypto.subtle SHA-256 required');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

/** AIRRAY01: 16-byte header (magic, JSON bytes, total bytes; u32 LE).
 * Canonical UTF-8 JSON {schema:1,version:1,metadata,sections} is followed by
 * ordered, 4-byte-aligned sections; all gaps/trailing padding are zero.
 * Metadata never merges with the section table. Caller bytes are copied before
 * the first await; raw payloads are not interpreted or converted to floats.
 */
export async function encodeTransportWorkload({ metadata, sections } = {}) {
  const ownedMetadata = metadataCopy(metadata);
  exactKeys(sections, NAMES);
  const owned = NAMES.map(name => {
    const bytes = data(sections, name);
    if (!(bytes instanceof Uint8Array)) throw TypeError('Uint8Array section required: ' + name);
    sectionLength(name, bytes.byteLength);
    return new Uint8Array(bytes);
  });
  const table = NAMES.map((name, i) => ({ name, offset: 0, length: owned[i].length, sha256: '0'.repeat(64) }));
  const envelope = { schema: 1, version: 1, metadata: ownedMetadata, sections: table };
  let json, total = 0, stable = false;
  for (let iteration = 0; iteration < 16; iteration++) {
    json = utf8.encode(JSON.stringify(envelope));
    if (json.length > MAX_JSON) throw RangeError('Workload JSON budget');
    let cursor = align(16 + json.length);
    stable = true;
    for (const entry of table) {
      if (entry.offset !== cursor) stable = false;
      entry.offset = cursor; cursor = align(cursor + entry.length);
    }
    total = cursor;
    if (total > MAX_TOTAL) throw RangeError('Workload total budget');
    if (stable) break;
  }
  if (!stable) throw Error('Workload layout did not converge');
  for (let i = 0; i < table.length; i++) table[i].sha256 = await sha256(owned[i]);
  json = utf8.encode(JSON.stringify(envelope));
  const result = new Uint8Array(total), header = new DataView(result.buffer);
  result.set(MAGIC); header.setUint32(8, json.length, true); header.setUint32(12, total, true);
  result.set(json, 16);
  owned.forEach((bytes, i) => result.set(bytes, table[i].offset));
  return result;
}

/** Strict decoding owns all returned sections; modifying the input or another
 * section cannot mutate them. Metadata and its descendants are frozen copies.
 */
export async function decodeTransportWorkload(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16 || bytes.length > MAX_TOTAL) throw RangeError('Workload bytes/budget');
  const owned = new Uint8Array(bytes), header = new DataView(owned.buffer);
  if (MAGIC.some((value, i) => owned[i] !== value)) throw Error('Workload magic/version');
  const jsonLength = header.getUint32(8, true), total = header.getUint32(12, true);
  if (total !== owned.length || jsonLength < 1 || jsonLength > MAX_JSON || 16 + jsonLength > total) throw RangeError('Workload header extent');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(owned.subarray(16, 16 + jsonLength));
  const envelope = JSON.parse(text);
  // Canonical serialization also rejects duplicate JSON keys and alternate forms.
  if (JSON.stringify(envelope) !== text) throw Error('Noncanonical workload JSON');
  exactKeys(envelope, ['schema', 'version', 'metadata', 'sections']);
  if (envelope.schema !== 1 || envelope.version !== 1) throw Error('Unsupported workload schema/version');
  const metadata = metadataCopy(envelope.metadata), table = envelope.sections;
  if (!Array.isArray(table) || table.length !== NAMES.length) throw Error('Invalid workload section table');
  let previousEnd = 16 + jsonLength;
  for (let i = 0; i < table.length; i++) {
    const entry = table[i];
    exactKeys(entry, ['name', 'offset', 'length', 'sha256']);
    if (entry.name !== NAMES[i] || !Number.isSafeInteger(entry.offset) || entry.offset !== align(previousEnd)
      || typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) throw Error('Invalid/overlapping section table');
    sectionLength(entry.name, entry.length);
    if (entry.offset + entry.length > total) throw RangeError('Section extent');
    for (let p = previousEnd; p < entry.offset; p++) if (owned[p] !== 0) throw Error('Nonzero workload padding');
    previousEnd = entry.offset + entry.length;
  }
  if (align(previousEnd) !== total) throw Error('Trailing workload bytes');
  for (let p = previousEnd; p < total; p++) if (owned[p] !== 0) throw Error('Nonzero workload padding');
  const sections = {};
  for (const entry of table) {
    const payload = owned.slice(entry.offset, entry.offset + entry.length);
    if (await sha256(payload) !== entry.sha256) throw Error('Section SHA-256 mismatch: ' + entry.name);
    sections[entry.name] = payload;
  }
  return Object.freeze({ schema: 1, version: 1, metadata, sections: Object.freeze(sections) });
}

/** Extract dry compact Prepare rays. Index 0 IS a real tile record. Tile origin
 * supplies pixel IDs; callers must account for any separate stereo/view offset.
 * Only eligibility markers are read for inactive records; their payload may be
 * stale/poisoned. Returns owned arrays and frozen {records,active,inactive} counts.
 */
export function extractSpecularTileRays({ scratch, tile, manifest } = {}) {
  if (!(scratch instanceof Uint8Array) || scratch.byteLength > 32 * MiB
    || !(tile instanceof Uint8Array) || tile.byteLength !== 16) throw TypeError('Invalid scratch/tile bytes');
  if (manifest?.recordType !== 'SpecularCompactPixel' || manifest.primaryWater !== false
    || manifest.bytesPerPixel !== 384 || manifest.entryPoint !== 'specularMain'
    || manifest.tileABI?.group !== 2 || manifest.tileABI?.binding !== 1 || manifest.tileABI?.bytes !== 16
    || manifest.tileABI?.type !== 'uniform' || manifest.tileABI?.dynamicOffset !== true
    || JSON.stringify(manifest.tileABI?.fields) !== '["localOriginX","localOriginY","width","height"]') {
    throw Error('Dry compact Specular manifest required');
  }
  const layouts = manifest.layouts, cache = new Map(), pending = new Set();
  const primitive = { f32: [4, 4], vec2f: [8, 8], vec3f: [12, 16], vec4f: [16, 16] };
  function layout(name) {
    if (Object.hasOwn(primitive, name)) return primitive[name];
    if (cache.has(name)) return cache.get(name);
    if (!layouts || !Object.hasOwn(layouts, name) || pending.has(name) || pending.size > 8) throw Error('Invalid manifest layout graph');
    const item = layouts[name]; pending.add(name);
    if (!Array.isArray(item.members) || !item.members.length || item.members.length > 32) throw Error('Invalid manifest members');
    let end = 0, alignment = 1;
    const names = new Set();
    for (const member of item.members) {
      if (!member || typeof member.name !== 'string' || names.has(member.name) || forbidden(member.name)) throw Error('Invalid manifest member');
      names.add(member.name);
      const [size, a] = layout(member.type), offset = Math.ceil(end / a) * a;
      if (member.offset !== offset || member.size !== size || member.alignment !== a) throw Error('Invalid manifest member layout');
      alignment = Math.max(alignment, a); end = offset + size;
    }
    const stride = Math.ceil(end / alignment) * alignment;
    if (item.stride !== stride || item.size !== stride || item.alignment !== alignment) throw Error('Invalid manifest struct layout');
    pending.delete(name); cache.set(name, [stride, alignment]); return [stride, alignment];
  }
  if (layout('SpecularCompactPixel')[0] !== 384 || layout('SpecularStageBase')[0] !== 192) throw Error('Compact record stride mismatch');
  function member(type, name, expected) {
    const result = layouts[type].members.find(item => item.name === name);
    if (!result || result.type !== expected) throw Error('Missing manifest field: ' + name);
    return result.offset;
  }
  const isSpecular = member('SpecularCompactPixel', 'isSpecular', 'f32');
  const base = member('SpecularCompactPixel', 'base', 'SpecularStageBase');
  const apply = base + member('SpecularStageBase', 'applyReflection', 'f32');
  const origin = base + member('SpecularStageBase', 'reflOrigin', 'vec3f');
  const direction = base + member('SpecularStageBase', 'reflDir', 'vec3f');
  const tileView = new DataView(tile.buffer, tile.byteOffset, tile.byteLength);
  const [x, y, width, height] = Array.from({ length: 4 }, (_, i) => tileView.getUint32(i * 4, true));
  const records = width * height;
  if (width < 1 || height < 1 || width > 256 || height > 256 || records > 256 * 256
    || x + width - 1 > 0xffffffff || y + height - 1 > 0xffffffff || scratch.length < records * 384) throw RangeError('Tile/scratch extent');
  const view = new DataView(scratch.buffer, scratch.byteOffset, scratch.byteLength), active = [];
  for (let index = 0; index < records; index++) {
    const at = index * 384;
    if (view.getFloat32(at + isSpecular, true) < .5 || view.getFloat32(at + apply, true) < .5) continue;
    for (const field of [origin, direction]) for (let axis = 0; axis < 3; axis++) {
      if (!Number.isFinite(view.getFloat32(at + field + axis * 4, true))) throw Error('Nonfinite active Specular ray');
    }
    active.push(index);
  }
  const rays = new Float32Array(active.length * 8), rayWords = new Uint32Array(rays.buffer);
  const pixelIds = new Uint32Array(active.length * 2);
  active.forEach((index, out) => {
    for (let axis = 0; axis < 3; axis++) {
      rayWords[out * 8 + axis] = view.getUint32(index * 384 + origin + axis * 4, true);
      rayWords[out * 8 + axis + 4] = view.getUint32(index * 384 + direction + axis * 4, true);
    }
    rays[out * 8 + 3] = 1;
    pixelIds[out * 2] = x + index % width; pixelIds[out * 2 + 1] = y + Math.floor(index / width);
  });
  return Object.freeze({ rays, pixelIds, counts: Object.freeze({ records, active: active.length, inactive: records - active.length }) });
}
