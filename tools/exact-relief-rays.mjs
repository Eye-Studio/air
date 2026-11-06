// Exact f32 Prepare records; requires independently matched capture provenance.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { maskWgslComments } from './global-relief-stepper.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const keys = ['recordStride', 'isSpecularOffset', 'applyReflectionOffset', 'originOffset', 'directionOffset'];
const tileKeys = ['x', 'y', 'width', 'height', 'dynamicOffset', 'workgroupsX', 'workgroupsY'];

export function rayRecordLayout(builder, source) {
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 },
    vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']) {
    const matches = [...maskWgslComments(source).matchAll(new RegExp(`\\bstruct\\s+${name}\\s*\\{([^}]*)\\}`, 'g'))];
    check(matches.length === 1, `Unique actual struct ${name}`);
    const body = matches[0][1], pattern = /(\w+)\s*:\s*(\w+)\s*,/g;
    check(!body.replace(pattern, '').trim(), `Actual struct fields ${name}`);
    types[name] = builder.layout([...body.matchAll(pattern)].map(([, name, type]) => ({ name, type })), types);
  }
  const field = (type, name, expected) => {
    const member = types[type].members.find(f => f.name === name);
    check(member?.type === expected, `Actual ray field ${name}`);
    return member.offset;
  };
  check(types.SpecularCompactPixel.stride === 384, 'Actual compact ray stride');
  const base = field('SpecularCompactPixel', 'base', 'SpecularStageBase');
  return { recordStride: 384,
    isSpecularOffset: field('SpecularCompactPixel', 'isSpecular', 'f32'),
    applyReflectionOffset: base + field('SpecularStageBase', 'applyReflection', 'f32'),
    originOffset: base + field('SpecularStageBase', 'reflOrigin', 'vec3f'),
    directionOffset: base + field('SpecularStageBase', 'reflDir', 'vec3f') };
}

export function parseExactReliefRays(bytes, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 16 && bytes.subarray(0, 8).toString() === 'AIRRAY01', 'Ray dump framing');
  const jsonSize = bytes.readUInt32LE(8), payloadSize = bytes.readUInt32LE(12);
  check(jsonSize > 0 && jsonSize <= 1024 * 1024 && payloadSize <= 64 * 1024 * 1024
    && bytes.length === 16 + jsonSize + payloadSize, 'Ray dump extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + jsonSize)), data = bytes.subarray(16 + jsonSize);
  check(expected && hash(expected.captureSha256) && hash(expected.stageSha256)
    && meta?.schemaVersion === 1 && meta.kind === 'exact-specular-prepare-records'
    && meta.captureSha256 === expected.captureSha256 && meta.stageSha256 === expected.stageSha256
    && Number.isInteger(meta.tileIndex) && meta.tileIndex >= 0 && meta.tileIndex < 4096
    && meta.tileIndex === expected.tileIndex && ['vulkan', 'dx12'].includes(meta.backend)
    && Number.isInteger(meta.repeat) && meta.repeat >= 0 && meta.repeat < 32
    && meta.phase === 'separate restored-input Prepare submission after checked output'
    && meta.performanceAccepted === false
    && (meta.qualityAccepted === undefined || meta.qualityAccepted === false), 'Ray dump provenance');
  if (meta.checkedOutput !== undefined) {
    const c = meta.checkedOutput;
    check(c && hash(c.outputSha256) && Number.isSafeInteger(c.mismatchedHalfWords) && c.mismatchedHalfWords >= 0
      && Number.isSafeInteger(c.nonfiniteHalfWords) && c.nonfiniteHalfWords >= 0
      && c.exact === (c.mismatchedHalfWords === 0 && c.nonfiniteHalfWords === 0), 'Checked output status');
  }
  check(keys.every(k => Number.isInteger(meta.layout?.[k]) && meta.layout[k] === expected.layout?.[k])
    && meta.layout.recordStride === 384, 'Ray dump actual ABI');
  check(tileKeys.every(k => Number.isInteger(meta.tile?.[k]) && meta.tile[k] === expected.tile?.[k])
    && meta.tile.x >= 0 && meta.tile.y >= 0 && meta.tile.width > 0 && meta.tile.height > 0
    && meta.tile.x + meta.tile.width <= 0x100000000 && meta.tile.y + meta.tile.height <= 0x100000000
    && meta.tile.width * meta.tile.height <= 65536
    && payloadSize === meta.tile.width * meta.tile.height * 384
    && meta.payloadBytes === payloadSize && hash(meta.payloadSha256) && digest(data) === meta.payloadSha256,
  'Ray dump tile or payload integrity');
  const spans = keys.slice(1).map(k => [meta.layout[k], k === 'originOffset' || k === 'directionOffset' ? 12 : 4]);
  check(spans.every(([offset, size]) => offset >= 0 && offset % 4 === 0 && offset + size <= 384)
    && spans.every(([a, size], i) => spans.every(([b, other], j) => i === j || a + size <= b || b + other <= a)), 'Ray field ranges');
  const rays = [], exactDigest = createHash('sha256');
  let minimumLength = Infinity, maximumLength = 0;
  for (let index = 0; index < meta.tile.width * meta.tile.height; index++) {
    const start = index * 384, a = data.readFloatLE(start + meta.layout.isSpecularOffset),
      b = data.readFloatLE(start + meta.layout.applyReflectionOffset);
    check(Number.isFinite(a) && Number.isFinite(b), 'Nonfinite ray flags');
    if (a < .5 || b < .5) continue;
    const origin = [], direction = [];
    for (let axis = 0; axis < 3; axis++) {
      origin.push(data.readFloatLE(start + meta.layout.originOffset + axis * 4));
      direction.push(data.readFloatLE(start + meta.layout.directionOffset + axis * 4));
    }
    check([...origin, ...direction].every(Number.isFinite), 'Nonfinite active ray');
    const length = Math.hypot(...direction);
    check(length > 1e-12, 'Degenerate active ray');
    minimumLength = Math.min(minimumLength, length); maximumLength = Math.max(maximumLength, length);
    const pixel = [meta.tile.x + index % meta.tile.width, meta.tile.y + Math.floor(index / meta.tile.width)];
    const address = Buffer.alloc(8); pixel.forEach((v, i) => address.writeUInt32LE(v, i * 4));
    exactDigest.update(address);
    exactDigest.update(data.subarray(start + meta.layout.originOffset, start + meta.layout.originOffset + 12));
    exactDigest.update(data.subarray(start + meta.layout.directionOffset, start + meta.layout.directionOffset + 12));
    rays.push({ index, pixel, origin, direction });
  }
  return { metadata: meta, rays, summary: { records: meta.tile.width * meta.tile.height,
    activeRays: rays.length, exactRaySha256: exactDigest.digest('hex'), payloadSha256: meta.payloadSha256,
    directionLength: rays.length ? [minimumLength, maximumLength] : null,
    qualityAccepted: false, checkedOutputExact: meta.checkedOutput?.exact ?? null,
    provenance: 'Matched capture, captured Prepare source and derived ABI; reproduced GPU Prepare, not whole-graph scratch readback.' } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error('Usage: DUMP.airrays SOURCE.airspc');
  const bytes = readFileSync(process.argv[2]), capture = readFileSync(process.argv[3]);
  check(capture.length >= 16 && capture.subarray(0, 8).toString() === 'AIRSPC01', 'Source capture framing');
  const size = capture.readUInt32LE(8);
  check(size > 0 && size <= 16 * 1024 * 1024 && capture.length === 16 + size + capture.readUInt32LE(12), 'Source capture extent');
  const source = JSON.parse(capture.subarray(16, 16 + size));
  const preliminarySize = bytes.length >= 16 ? bytes.readUInt32LE(8) : 0;
  check(preliminarySize > 0 && preliminarySize <= 1024 * 1024 && bytes.length >= 16 + preliminarySize, 'Ray metadata extent');
  const tileIndex = JSON.parse(bytes.subarray(16, 16 + preliminarySize)).tileIndex;
  const prepare = source.manifest.stages[0];
  check(prepare.id === 'specularPrepare', 'Captured Prepare source');
  const loaded = await loadRayTransport('specular');
  const result = parseExactReliefRays(bytes, { captureSha256: digest(capture), stageSha256: digest(prepare.code),
    tileIndex, tile: source.transport.plan.tiles[tileIndex], layout: rayRecordLayout(loaded.window.EngineGlassTransportBuilder, prepare.code) });
  console.log(JSON.stringify(result.summary, null, 2));
}
