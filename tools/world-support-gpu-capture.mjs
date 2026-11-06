// Selected GPU containment diagnostic, not a spatial certificate or cost candidate.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { capturedWorldHeightSupport } from './captured-world-height-support.mjs';
import { outwardF32 } from './composed-height-interval.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const scalar = n => {
  if (!Number.isFinite(n)) throw Error('Finite GPU diagnostic constant required');
  return Math.fround(n).toExponential(9);
};
const vector = a => `vec4f(${a.map(scalar).join(', ')})`;
export function worldSupportGpuCapture(input, range, { negativeControl = false } = {}) {
  if (typeof negativeControl !== 'boolean') throw Error('Boolean negative control required');
  const { model, snapshot, captureSha256 } = capturedWorldHeightSupport(input);
  const cases = [1, 10, 1000].map(size => {
    const minimum = [-size, -size, -size], maximum = [size, size, size];
    const result = model.query({ minimum, maximum });
    return { kind: 'box', minimum, maximum, field: outwardF32(result.field) };
  });
  const up = model.frame.cameraPosition.map((v, i) => v - model.frame.bodyCenter[i]);
  const length = Math.hypot(...up), normal = up.map(v => v / length);
  const ray = { origin: normal.map(v => Math.fround(v * 2)), direction: [0, Math.fround(normal[2]), Math.fround(-normal[1])], minimumT: 0, maximumT: 2000 };
  cases.push({ kind: 'ray', ...ray, field: outwardF32(model.querySegment(ray).field) });
  if (negativeControl) cases[0].field = [0, 0];
  const size = input.readUInt32LE(8), meta = JSON.parse(input.subarray(16, 16 + size));
  const solar = meta.manifest.stages.find(s => s.id === 'specularSolarLighting'), entry = range(solar.code, 'specularMain');
  const constants = cases.map(c => [c.kind === 'box' ? [...c.minimum, 0] : [...c.origin, 1],
    c.kind === 'box' ? [...c.maximum, 0] : [...c.direction, c.maximumT], [...c.field, 0, 0]]);
  const arrays = [0, 1, 2].map(i => `const WORLD_SUPPORT_${i}: array<vec4f, ${cases.length}> = array<vec4f, ${cases.length}>(
  ${constants.map(c => vector(c[i])).join(',\n  ')});`).join('\n');
  const main = `fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let at = u32(pixel.y) * dims.x + u32(pixel.x);
  let kind = at % ${cases.length}u;
  let sampleIndex = at / ${cases.length}u;
  let a = WORLD_SUPPORT_0[kind]; let b = WORLD_SUPPORT_1[kind]; let bounds = WORLD_SUPPORT_2[kind];
  let grid = vec3f(f32(sampleIndex % 33u), f32((sampleIndex / 33u) % 33u), f32((sampleIndex / 1089u) % 33u)) / 32.0;
  var position = mix(a.xyz, b.xyz, grid);
  if (a.w > 0.5) { position = a.xyz + b.xyz * (f32(sampleIndex % 65537u) / 65536.0 * b.w); }
  let field = globalReliefField(position);
  let contained = field >= bounds.x && field <= bounds.y;
  textureStore(fxTemp, pixel, vec4f(field, f32(kind), select(0.0, 1.0, contained), 1.0));
}`;
  const compose = { ...structuredClone(solar), id: 'specularCompose', file: 'world-support-diagnostic.wgsl',
    code: solar.code.slice(0, entry.start) + main + solar.code.slice(entry.end) + '\n' + arrays };
  meta.manifest.stages[4] = compose;
  meta.transport.schedule[4].readonly = false;
  meta.qaDiagnostic = { kind: 'world-support-containment-v1', captureSha256,
    logicalSha256: snapshot.logicalSha256, frameSha256: model.frameSha256, cases,
    flags: ['mappingCertificate=false', 'portableWgslCertificate=false', 'canRejectRay=false'],
    channels: ['roundedFieldForDisplayOnly', 'caseIndex', 'exactF32ContainmentFlag', 'publicationSentinel'] };
  if (negativeControl) meta.qaDiagnostic.negativeControl = 'First bound deliberately replaced by [0,0]';
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(input.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, input.subarray(16 + size)]);
}
export function analyzeWorldSupportGpu(bytes, width, height, caseCount = 4) {
  if (!Buffer.isBuffer(bytes) || typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer
    || ![width, height, caseCount].every(Number.isInteger) || width < 1 || height < 1
    || caseCount < 1 || caseCount > 64 || width * height > 16_777_216 || bytes.length !== width * height * 8) throw Error('Exact diagnostic extent required');
  const half = word => {
    const exponent = word >> 10 & 31, fraction = word & 1023;
    return (word & 32768 ? -1 : 1) * (exponent === 31 ? (fraction ? NaN : Infinity)
      : exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
  };
  const cases = Array.from({ length: caseCount }, (_, index) => ({ index, samples: 0, escaped: 0 }));
  for (let offset = 0; offset < bytes.length; offset += 8) {
    const [field, index, contained, sentinel] = [0, 2, 4, 6].map(k => half(bytes.readUInt16LE(offset + k)));
    if (!Number.isFinite(field) || !Number.isInteger(index) || index !== offset / 8 % caseCount
      || ![0, 1].includes(contained) || sentinel !== 1) throw Error(`Invalid world support pixel ${offset / 8}`);
    cases[index].samples++; cases[index].escaped += 1 - contained;
  }
  const escaped = cases.reduce((sum, c) => sum + c.escaped, 0);
  const coverageComplete = caseCount === 4 && cases.every((c, i) => c.samples >= (i === 3 ? 65537 : 35937));
  return { kind: 'world-support-containment-v1', width, height, cases, coverageComplete,
    selectionContained: coverageComplete && escaped === 0,
    sha256: createHash('sha256').update(bytes).digest('hex'), escaped,
    limits: 'Selected F32 containment flags only. No universal numeric/world certificate or performance acceptance.' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--analyze') {
    if (process.argv.length !== 6) throw Error('Usage: --analyze FILE.rgba16float WIDTH HEIGHT');
    console.log(JSON.stringify(analyzeWorldSupportGpu(readFileSync(process.argv[3]), Number(process.argv[4]), Number(process.argv[5]))));
  } else {
    if (![4, 5].includes(process.argv.length) || process.argv.length === 5 && process.argv[4] !== '--invalid-bound'
      || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc [--invalid-bound]');
    const { builder } = await loadRayTransport('specular');
    const output = worldSupportGpuCapture(readFileSync(process.argv[2]), builder.functionRange,
      { negativeControl: process.argv[4] === '--invalid-bound' });
    writeFileSync(process.argv[3], output, { flag: 'wx' });
    console.log(createHash('sha256').update(output).digest('hex'));
  }
}
