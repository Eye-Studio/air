// Post-Expand inputs from a separate restored-input submission, not image acceptance.
import { createHash } from 'node:crypto';
import { rayRecordLayout } from './exact-relief-rays.mjs';
import { maskWgslComments } from './global-relief-stepper.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const vectorKeys = ['originOffset', 'directionOffset', 'leafDirectionOffset'];
const fieldKeys = ['isSpecularOffset', 'applyReflectionOffset', ...vectorKeys, 'leafHitDistanceOffset'];
const tileKeys = ['x', 'y', 'width', 'height', 'dynamicOffset', 'workgroupsX', 'workgroupsY'];
const u32 = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

export function solarRecordLayout(builder, source) {
  const base = rayRecordLayout(builder, source);
  const clean = maskWgslComments(source);
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 },
    vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  const visiting = new Set();
  const resolve = name => {
    if (Object.hasOwn(types, name)) return types[name];
    check(!visiting.has(name), 'Recursive actual Solar struct');
    const matches = [...clean.matchAll(new RegExp(`\\bstruct\\s+${name}\\s*\\{([^}]*)\\}`, 'g'))];
    check(matches.length === 1, `Unique actual Solar struct ${name}`);
    const pattern = /(\w+)\s*:\s*(\w+)\s*,/g, body = matches[0][1];
    check(!body.replace(pattern, '').trim(), `Actual Solar struct fields ${name}`);
    const fields = [...body.matchAll(pattern)].map(([, name, type]) => ({ name, type }));
    check(new Set(fields.map(f => f.name)).size === fields.length, 'Duplicate actual Solar field');
    visiting.add(name);
    for (const f of fields) resolve(f.type);
    visiting.delete(name);
    return types[name] = builder.layout(fields, types);
  };
  const member = (type, name, expectedType) => {
    const field = resolve(type).members.find(f => f.name === name);
    check(field && (!expectedType || field.type === expectedType), `Actual Solar field ${name}`);
    return field;
  };
  const leaf = member('SpecularCompactPixel', 'leaf');
  const rd = member(leaf.type, 'rd', 'vec3f'), hit = member(leaf.type, 'hit');
  const t = member(hit.type, 't', 'f32');
  return { ...base, leafDirectionOffset: leaf.offset + rd.offset,
    leafHitDistanceOffset: leaf.offset + hit.offset + t.offset };
}

export function parseExactSolarInputRays(bytes, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 16
    && bytes.subarray(0, 8).equals(Buffer.from('AIRRAY01')), 'Solar dump framing');
  const jsonSize = bytes.readUInt32LE(8), payloadSize = bytes.readUInt32LE(12);
  check(jsonSize > 0 && jsonSize <= 1024 * 1024 && payloadSize <= 64 * 1024 * 1024
    && bytes.length === 16 + jsonSize + payloadSize, 'Solar dump extent');
  const meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(16, 16 + jsonSize)));
  const data = bytes.subarray(16 + jsonSize);
  check(expected && ['captureSha256', 'stageSha256', 'expandStageSha256'].every(k =>
    hash(expected[k]) && hash(meta?.[k]) && meta[k] === expected[k])
    && meta.schemaVersion === 1 && meta.kind === 'exact-specular-solar-input-records'
    && meta.phase === 'solar-input' && meta.dispatchStages === 2
    && Number.isInteger(meta.tileIndex) && meta.tileIndex >= 0 && meta.tileIndex < 4096
    && meta.tileIndex === expected.tileIndex && ['vulkan', 'dx12'].includes(meta.backend)
    && Number.isInteger(meta.repeat) && meta.repeat >= 0 && meta.repeat < 32
    && meta.qualityAccepted === false && meta.performanceAccepted === false, 'Solar dump provenance');
  if (meta.checkedOutput !== undefined) {
    const c = meta.checkedOutput;
    check(c && hash(c.outputSha256) && Number.isSafeInteger(c.mismatchedHalfWords) && c.mismatchedHalfWords >= 0
      && Number.isSafeInteger(c.nonfiniteHalfWords) && c.nonfiniteHalfWords >= 0
      && c.exact === (c.mismatchedHalfWords === 0 && c.nonfiniteHalfWords === 0), 'Checked output status');
  }
  const layout = meta.layout;
  check(['recordStride', ...fieldKeys].every(k => Number.isInteger(layout?.[k]) && layout[k] === expected.layout?.[k])
    && layout.recordStride === 384, 'Solar dump actual ABI');
  const spans = fieldKeys.map(k => [layout[k], vectorKeys.includes(k) ? 12 : 4, vectorKeys.includes(k) ? 16 : 4]);
  check(spans.every(([offset, size, alignment]) => offset >= 0 && offset % alignment === 0 && offset + size <= 384)
    && spans.every(([a, size], i) => spans.every(([b, other], j) => i === j || a + size <= b || b + other <= a)),
  'Solar field ranges');
  const tile = meta.tile;
  check(tileKeys.every(k => u32(tile?.[k]) && tile[k] === expected.tile?.[k])
    && tile.width > 0 && tile.height > 0 && tile.x + tile.width <= 0x100000000
    && tile.y + tile.height <= 0x100000000 && tile.width * tile.height <= 65536
    && tile.dynamicOffset % 256 === 0 && tile.workgroupsX > 0 && tile.workgroupsY > 0
    && payloadSize === tile.width * tile.height * 384 && meta.payloadBytes === payloadSize
    && hash(meta.payloadSha256) && digest(data) === meta.payloadSha256, 'Solar tile or payload integrity');
  let activeRecords = 0;
  const skyRecordIndices = [];
  for (let index = 0; index < tile.width * tile.height; index++) {
    const start = index * 384;
    const a = data.readFloatLE(start + layout.isSpecularOffset);
    const b = data.readFloatLE(start + layout.applyReflectionOffset);
    check(Number.isFinite(a) && Number.isFinite(b), 'Nonfinite Solar flags');
    if (a < 0.5 || b < 0.5) continue;
    activeRecords++;
    const t = data.readFloatLE(start + layout.leafHitDistanceOffset);
    const rd = [0, 1, 2].map(axis => data.readFloatLE(start + layout.leafDirectionOffset + axis * 4));
    check(Number.isFinite(t) && rd.every(Number.isFinite), 'Nonfinite active Solar leaf');
    if (t < 0.0) skyRecordIndices.push(index);
  }
  return { metadata: meta, rawRecords: Buffer.from(data), skyRecordIndices,
    summary: { records: tile.width * tile.height, activeRecords, skyRecords: skyRecordIndices.length,
      nonfinite: 0, payloadSha256: meta.payloadSha256, qualityAccepted: false, performanceAccepted: false,
      checkedOutputExact: meta.checkedOutput?.exact ?? null,
      provenance: 'Matched capture, Prepare/Expand source hashes and derived ABI; separate restored-input submission, not whole-graph scratch readback.' } };
}
