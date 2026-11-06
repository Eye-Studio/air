import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { fusePointParentSource, fusePointParentCapture } from '../tools/point-parent-call-fusion-capture.mjs';

const loaded = await loadRayTransport('specular');
const range = loaded.builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true };
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, params);
const source = graph.files['specular-solar-lighting.wgsl'];
const before = range(source, 'globalReliefTraceSample').text;
const output = fusePointParentSource(source, range);
const after = range(output, 'globalReliefTraceSample').text;

test('one unchanged parent branch; all source outside the function remains exact', () => {
  assert.equal(before.split('let localERP = parentERPDirectionalTrace(').length, 3);
  assert.equal(after.split('let localERP = parentERPDirectionalTrace(').length, 2);
  const tail = '    if (distance > 1.0) {';
  assert.equal(after.slice(after.indexOf(tail)), before.slice(before.indexOf(tail)));
  const b = range(source, 'globalReliefTraceSample'), a = range(output, 'globalReliefTraceSample');
  assert.equal(output.slice(0, a.start) + b.text + output.slice(a.end), source);
});

test('unknown functions, duplicate injection and source drift fail closed', () => {
  assert.equal(fusePointParentSource('fn unrelated() {}', range), 'fn unrelated() {}');
  assert.throws(() => fusePointParentSource(source.replace(before, before.replace('{', '{ ')), range));
  assert.throws(() => fusePointParentSource(output, range), /Published/);
  assert.throws(() => fusePointParentSource(source, (s, n) => ({ ...range(s, n), end: -1 })), /Published/);
  assert.throws(() => fusePointParentCapture(Buffer.from('bad'), range), /Published/);
});

// Exercise the actual selection prefix; mock only unchanged heavy callees/tails.
function selection(fn) {
  let body = fn.slice(fn.indexOf('{') + 1, fn.indexOf('    if (localDescriptor > 0u) {'));
  const broadMarker = '    if (broad > 1.0) {';
  if (body.includes(broadMarker)) {
    const start = body.indexOf(broadMarker), open = body.indexOf('{', start);
    let end = open + 1, depth = 1;
    while (depth) { if (body[end] === '{') depth++; if (body[end] === '}') depth--; end++; }
    body = body.slice(0, start) + `    if (broad > 1.0) { return parent(broad); }` + body.slice(end);
  }
  const start = body.indexOf('    if (distance > 1.0) {');
  body = body.slice(0, start) + '    if (distance > 1.0) { return parent(distance); }\nreturn detailed(distance);';
  body = body.replace('var frame: PointHeightFrame;', 'let frame;').replace('var coordinate: vec2f;', 'let coordinate;')
    .replaceAll('var ', 'let ').replace('u32(globalRelief[15])', 'descriptor');
  return new Function('descriptor', 'globalReliefPointDistanceAt', 'globalReliefPointFrameAt',
    'pointHeightCoordinate', 'pointFusionDistance', 'parent', 'detailed', 'pos', body);
}
test('actual old/new prefixes preserve selected calls, arguments and skipped point work', () => {
  const old = selection(before), next = selection(after);
  const values = [-Infinity, -1, -0, 0, 0.5, 1, 1.000001, 2, Infinity, NaN];
  for (const broad of values) for (const distance of values) {
    const run = fn => {
      const calls = [], pos = { p: 1 }, frame = { f: 1 }, coordinate = { c: 1 };
      const record = (name, result) => (...args) => { calls.push([name, ...args]); return result; };
      const result = fn(16, record('broad', broad), record('frame', frame), record('coordinate', coordinate),
        record('distance', distance), record('parent', 'parent'), record('detailed', 'detailed'), pos);
      return { result, calls };
    };
    assert.deepEqual(run(next), run(old));
  }
});

const path = new URL('../.air-agents/sky-fusion-217-20261106.airspc', import.meta.url);
test('actual capture changes source only, preserving metadata and entire resource payload', { skip: !existsSync(path) }, () => {
  const bytes = readFileSync(path), out = fusePointParentCapture(bytes, range);
  const parse = value => { const n = value.readUInt32LE(8); return { meta: JSON.parse(value.subarray(16, 16 + n)), payload: value.subarray(16 + n) }; };
  const a = parse(bytes), b = parse(out);
  assert.deepEqual(b.payload, a.payload);
  for (const [i, stage] of b.meta.manifest.stages.entries()) {
    assert.equal(stage.code, stage.id === 'specularSolarLighting'
      ? fusePointParentSource(a.meta.manifest.stages[i].code, range) : a.meta.manifest.stages[i].code);
    stage.code = a.meta.manifest.stages[i].code;
  }
  assert.deepEqual(b.meta, a.meta);
});
