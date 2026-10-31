const MIB = 1024 * 1024, TOTAL = 128 * MIB, JSON_LIMIT = 64 * 1024;
const MAGIC = [65, 73, 82, 83, 76, 70, 48, 49]; // AIRSLF01
const POINT = 'after-specularLighting';
const NAMES = ['scratch', 'tile', 'uniforms', 'relief', 'prepare', 'expand', 'lighting', 'solar'];
const LIMITS = [32 * MIB, 16, 64 * 1024, 80 * MIB, 2 * MIB, 2 * MIB, 2 * MIB, 2 * MIB];
const utf8 = new TextEncoder(), align = n => Math.ceil(n / 4) * 4;
const forbidden = key => ['__proto__', 'constructor', 'prototype'].includes(key);
function own(object, key) {
  const d = object && Object.getOwnPropertyDescriptor(object, key);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Own data property required: ' + key);
  return d.value;
}
function shape(object, keys) {
  if (!object || typeof object !== 'object' || Reflect.ownKeys(object).length !== keys.length
      || keys.some(key => !Object.hasOwn(object, key))) throw TypeError('Solar workload object shape');
}
function metadataCopy(input) {
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 16384 || depth > 16) throw RangeError('Metadata complexity');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.length <= JSON_LIMIT) return value;
    if (!value || typeof value !== 'object') throw TypeError('Plain JSON metadata required');
    if (Array.isArray(value)) {
      if (value.length > 8192 || Reflect.ownKeys(value).length !== value.length + 1) throw RangeError('Metadata array');
      return Object.freeze(Array.from({ length: value.length }, (_, i) => copy(own(value, i), depth + 1)));
    }
    const p = Object.getPrototypeOf(value);
    if (p !== null && Object.getPrototypeOf(p) !== null) throw TypeError('Metadata prototype');
    const keys = Reflect.ownKeys(value), result = {};
    if (keys.length > 4096) throw RangeError('Metadata object budget');
    for (const key of keys) {
      if (typeof key !== 'string' || forbidden(key) || depth === 0 && ['schema', 'version', 'sections'].includes(key)) throw TypeError('Reserved metadata key');
      result[key] = copy(own(value, key), depth + 1);
    }
    return Object.freeze(result);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw TypeError('Metadata object required');
  const result = copy(input, 0);
  if (result.capturePoint !== POINT) throw Error('Post-Lighting capturePoint required');
  if (utf8.encode(JSON.stringify(result)).length > JSON_LIMIT) throw RangeError('Metadata JSON budget');
  return result;
}
function sectionLength(name, length) {
  const i = NAMES.indexOf(name);
  if (i < 0 || !Number.isSafeInteger(length) || length < 0 || length > LIMITS[i]
      || name === 'tile' && length !== 16) throw RangeError('Section budget: ' + name);
}
async function hash(bytes) {
  if (!globalThis.crypto?.subtle) throw Error('crypto.subtle SHA-256 required');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('');
}

/** AIRSLF01: 16B magic/JSON-length/total-length header, LE u32; canonical JSON
 * schema1/version1/capturePoint, ordered SHA-256 sections, zero 4B padding.
 * Inputs are snapshotted before awaiting. This is NOT a full Solar resource
 * snapshot: scene geometry/material/texture bindings are absent, so the packet
 * is insufficient for standalone Solar replay. No GPU/cost/FPS claim.
 */
export async function encodeSolarLeafWorkload({ metadata, sections } = {}) {
  const ownedMetadata = metadataCopy(metadata); shape(sections, NAMES);
  const inputs = NAMES.map(name => {
    const bytes = own(sections, name);
    if (!(bytes instanceof Uint8Array)) throw TypeError('Uint8Array section required');
    sectionLength(name, bytes.length); return bytes;
  });
  const owned = inputs.map(bytes => new Uint8Array(bytes));
  const table = NAMES.map((name, i) => ({ name, offset: 0, length: owned[i].length, sha256: '0'.repeat(64) }));
  const envelope = { schema: 1, version: 1, capturePoint: POINT, metadata: ownedMetadata, sections: table };
  let json, total = 0, stable = false;
  for (let iteration = 0; iteration < 16; iteration++) {
    json = utf8.encode(JSON.stringify(envelope));
    if (json.length > JSON_LIMIT) throw RangeError('Workload JSON budget');
    let cursor = align(16 + json.length); stable = true;
    for (const item of table) {
      if (item.offset !== cursor) stable = false;
      item.offset = cursor; cursor = align(cursor + item.length);
    }
    total = cursor;
    if (total > TOTAL) throw RangeError('Workload total budget');
    if (stable) break;
  }
  if (!stable) throw Error('Solar workload layout convergence');
  for (let i = 0; i < owned.length; i++) table[i].sha256 = await hash(owned[i]);
  json = utf8.encode(JSON.stringify(envelope));
  const bytes = new Uint8Array(total), view = new DataView(bytes.buffer);
  bytes.set(MAGIC); view.setUint32(8, json.length, true); view.setUint32(12, total, true); bytes.set(json, 16);
  owned.forEach((item, i) => bytes.set(item, table[i].offset));
  return bytes;
}

export async function decodeSolarLeafWorkload(input) {
  if (!(input instanceof Uint8Array) || input.length < 16 || input.length > TOTAL) throw RangeError('Solar workload bytes/budget');
  const bytes = new Uint8Array(input), view = new DataView(bytes.buffer);
  if (MAGIC.some((x, i) => bytes[i] !== x)) throw Error('Solar workload magic');
  const length = view.getUint32(8, true), total = view.getUint32(12, true);
  if (total !== bytes.length || length < 1 || length > JSON_LIMIT || 16 + length > total) throw RangeError('Workload header extent');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(16, 16 + length));
  const envelope = JSON.parse(text);
  if (JSON.stringify(envelope) !== text) throw Error('Noncanonical workload JSON');
  shape(envelope, ['schema', 'version', 'capturePoint', 'metadata', 'sections']);
  if (envelope.schema !== 1 || envelope.version !== 1 || envelope.capturePoint !== POINT) throw Error('Solar workload schema/capturePoint');
  const metadata = metadataCopy(envelope.metadata), table = envelope.sections;
  if (!Array.isArray(table) || table.length !== NAMES.length) throw Error('Solar section table');
  let end = 16 + length;
  for (let i = 0; i < table.length; i++) {
    const item = table[i]; shape(item, ['name', 'offset', 'length', 'sha256']);
    if (item.name !== NAMES[i] || !Number.isSafeInteger(item.offset) || item.offset !== align(end)
        || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) throw Error('Invalid/overlapping section table');
    sectionLength(item.name, item.length);
    if (item.offset + item.length > total) throw RangeError('Section extent');
    for (let j = end; j < item.offset; j++) if (bytes[j]) throw Error('Nonzero workload padding');
    end = item.offset + item.length;
  }
  if (align(end) !== total) throw Error('Trailing workload bytes');
  for (let j = end; j < total; j++) if (bytes[j]) throw Error('Nonzero workload padding');
  const sections = {};
  for (const item of table) {
    const payload = bytes.slice(item.offset, item.offset + item.length);
    if (await hash(payload) !== item.sha256) throw Error('Section SHA-256 mismatch: ' + item.name);
    sections[item.name] = payload;
  }
  return Object.freeze({ schema: 1, version: 1, capturePoint: POINT, metadata, sections: Object.freeze(sections) });
}

const FIELDS = {
  Hit: [['t', 'f32'], ['normal', 'vec3f'], ['color', 'vec3f'], ...['reflectivity', 'roughness', 'emission', 'isGravityBody', 'isCharacter', 'isRing', 'isWater'].map(n => [n, 'f32']), ['uv', 'vec2f'], ['sphereId', 'f32']],
  SpecularStageBase: [...['applyReflection', 'reflectionFade', 'mixFactor', 'useShaded'].map(n => [n, 'f32']), ...['camPos', 'rd', 'reflOrigin', 'reflDir'].map(n => [n, 'vec3f']), ['primaryHit', 'Hit'], ['baseColor', 'vec3f']],
  SpecularContinuationLeaf: [['ro', 'vec3f'], ['rd', 'vec3f'], ['hit', 'Hit'], ...['useShaded', 'useApprox', 'inWater', 'waterPath', 'status'].map(n => [n, 'f32']), ['color', 'vec3f'], ['weight', 'f32']],
  SpecularCompactPixel: [...['isSpecular', 'usePassThrough', 'atmosphereDist', 'pad'].map(n => [n, 'f32']), ['base', 'SpecularStageBase'], ['leaf', 'SpecularContinuationLeaf']],
};
function compactLayout(manifest) {
  if (manifest?.recordType !== 'SpecularCompactPixel' || manifest.primaryWater !== false || manifest.bytesPerPixel !== 384
      || manifest.entryPoint !== 'specularMain' || manifest.tileABI?.group !== 2 || manifest.tileABI.binding !== 1
      || manifest.tileABI.bytes !== 16 || manifest.tileABI.type !== 'uniform' || manifest.tileABI.dynamicOffset !== true
      || JSON.stringify(manifest.tileABI.fields) !== '["localOriginX","localOriginY","width","height"]') throw Error('Dry compact Specular manifest required');
  const types = { f32: [4, 4], vec2f: [8, 8], vec3f: [12, 16] }, offsets = {};
  for (const [name, fields] of Object.entries(FIELDS)) {
    const item = manifest.layouts?.[name];
    if (!item || !Array.isArray(item.members) || item.members.length !== fields.length) throw Error('Manifest members');
    let end = 0, alignment = 1; offsets[name] = {};
    fields.forEach(([field, type], i) => {
      const [size, a] = types[type], offset = Math.ceil(end / a) * a, member = item.members[i];
      if (member.name !== field || member.type !== type || member.offset !== offset || member.size !== size || member.alignment !== a) throw Error('Manifest member ABI');
      offsets[name][field] = offset; alignment = Math.max(alignment, a); end = offset + size;
    });
    const stride = Math.ceil(end / alignment) * alignment;
    if (item.size !== stride || item.stride !== stride || item.alignment !== alignment) throw Error('Manifest stride');
    types[name] = [stride, alignment];
  }
  return offsets;
}

/** Counts classify current post-Lighting records, not emitted query counts.
 * pixelIds/categories cover ALL local row-major records (record0 is real).
 * Only markers are read for inactive records; active branches require finite
 * ro/rd/prior-color/t, plus the fields consumed by their Solar branch.
 */
export function summarizeSolarLeafWorkload({ scratch, tile, manifest } = {}) {
  if (!(scratch instanceof Uint8Array) || scratch.length > 32 * MIB || !(tile instanceof Uint8Array) || tile.length !== 16) throw TypeError('Solar scratch/tile bytes');
  const offsets = compactLayout(manifest), tv = new DataView(tile.buffer, tile.byteOffset, 16);
  const [x, y, width, height] = [0, 1, 2, 3].map(i => tv.getUint32(i * 4, true));
  const records = width * height;
  if (!width || !height || width > 256 || height > 256 || x + width - 1 > 0xffffffff
      || y + height - 1 > 0xffffffff || scratch.length < records * 384) throw RangeError('Tile/scratch extent');
  const view = new DataView(scratch.buffer, scratch.byteOffset, scratch.byteLength);
  const counts = { records, nonSpecular: 0, passThrough: 0, disabledReflection: 0, sky: 0, unshaded: 0, emissive: 0, shadedSurface: 0 };
  const categories = [], pixelIds = new Uint32Array(records * 2);
  for (let index = 0; index < records; index++) {
    const start = index * 384, base = start + offsets.SpecularCompactPixel.base, leaf = start + offsets.SpecularCompactPixel.leaf;
    const hit = leaf + offsets.SpecularContinuationLeaf.hit;
    const read = at => { const value = view.getFloat32(at, true); if (!Number.isFinite(value)) throw Error('Nonfinite required Solar field at record ' + index); return value; };
    const vector = (at, count = 3) => { for (let k = 0; k < count; k++) read(at + k * 4); };
    const specular = read(start + offsets.SpecularCompactPixel.isSpecular), pass = read(start + offsets.SpecularCompactPixel.usePassThrough);
    let category;
    if (pass > 0.5) {
      if (!(specular < 0.5)) throw Error('Contradictory Specular/passThrough markers');
      category = 'passThrough';
    } else if (specular < 0.5) category = 'nonSpecular';
    else if (read(base + offsets.SpecularStageBase.applyReflection) < 0.5) category = 'disabledReflection';
    else {
      vector(leaf + offsets.SpecularContinuationLeaf.ro); vector(leaf + offsets.SpecularContinuationLeaf.rd);
      vector(leaf + offsets.SpecularContinuationLeaf.color);
      const t = read(hit + offsets.Hit.t);
      if (t < 0) category = 'sky';
      else if (!(read(leaf + offsets.SpecularContinuationLeaf.useShaded) > 0.5)) {
        vector(hit + offsets.Hit.color); category = 'unshaded';
      } else if (read(hit + offsets.Hit.emission) > Math.fround(0.001)) category = 'emissive';
      else {
        for (const [name, type] of FIELDS.Hit) vector(hit + offsets.Hit[name], type === 'vec3f' ? 3 : type === 'vec2f' ? 2 : 1);
        read(leaf + offsets.SpecularContinuationLeaf.useApprox); category = 'shadedSurface';
      }
    }
    counts[category]++; categories.push(category);
    pixelIds[index * 2] = x + index % width; pixelIds[index * 2 + 1] = y + Math.floor(index / width);
  }
  return Object.freeze({ counts: Object.freeze(counts), pixelIds, categories: Object.freeze(categories),
    scope: 'Authentic post-Lighting leaf classification only; insufficient resources for standalone Solar replay. No query, GPU timing or FPS inference.' });
}
