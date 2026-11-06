import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { buildReliefFrameUniformCandidate, packReliefFrameUniform } from '../tools/relief-frame-uniform-candidate.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const stages = [buildBodyQueryStage(source, selector, groups),
  buildSkyQueryColorStage(source, selector, groups, { reference: true })];
const fn = (code, name) => selector.functionRange(code, name).text;
const build = stage => buildReliefFrameUniformCandidate(stage, selector);

for (const stage of stages) {
  test(`${stage.id}: exact prefix retains fallback and every other generated function byte-for-byte`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    assert.deepEqual(stage, before);
    const original = fn(stage.code, 'globalReliefPointFrameAt');
    const expected = original.replace('{', '{\n  if (descriptor == qaReliefFrame.descriptor) { return qaReliefFrame.frame; }');
    assert.equal(fn(candidate.code, 'globalReliefPointFrameAt'), expected);
    assert.equal(candidate.code.slice(0, stage.code.length + expected.length - original.length),
      stage.code.replace(original, expected), 'only the frame-function prefix changes existing source');
    for (const [, name] of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (name !== 'globalReliefPointFrameAt') assert.equal(fn(candidate.code, name), fn(stage.code, name), name);
    }
    for (const name of ['globalReliefPointVector', 'globalReliefHeaderOk', 'pointHeightCoordinate', 'pointHeightSample']) {
      assert.equal(fn(candidate.code, name), fn(stage.code, name));
    }
  });

  test(`${stage.id}: 144-byte uniform ABI clones layouts and preserves original stage metadata`, () => {
    const before = structuredClone(stage), candidate = build(stage);
    for (const key of Object.keys(stage).filter(k => !['code', 'bindGroups', 'manifest'].includes(k))) assert.deepEqual(candidate[key], stage[key]);
    assert.equal(candidate.entryPoint, stage.entryPoint);
    assert.deepEqual(candidate.bindGroups[0].entries.find(e => e.binding === 19), {
      binding: 19, visibility: 4, buffer: { type: 'uniform', minBindingSize: 144 },
    });
    assert.deepEqual(candidate.bindGroups[0].entries.filter(e => e.binding !== 19), stage.bindGroups[0].entries);
    assert.deepEqual(candidate.bindGroups.slice(1), stage.bindGroups.slice(1));
    assert.ok(candidate.code.includes('struct QaReliefFrameUniform { descriptor: u32, pad0: u32, pad1: u32, pad2: u32, frame: PointHeightFrame, }'));
    assert.ok(candidate.code.includes('@group(0) @binding(19) var<uniform> qaReliefFrame: QaReliefFrameUniform;'));
    assert.match(candidate.manifest.activation, /^QA candidate only/);
    for (const key of ['actorFrameOnly', 'retainsOriginalFallback', 'preservesHeaderValidation', 'requiresImmutableSnapshot', 'requiresMatchingFieldSnapshot']) assert.equal(candidate.manifest[key], true);
    assert.equal(candidate.manifest.uniformBytes, 144);
    assert.equal(candidate.manifest.performanceAccepted, false);
    assert.equal(candidate.manifest.fullSceneAccepted, false);
    candidate.bindGroups[0].entries[0].visibility = 0;
    candidate.manifest.foreign = true;
    assert.deepEqual(stage, before);
  });
}

test('namespace and source/layout binding19 collisions reject without rewriting caller', () => {
  for (const extra of ['const qaReliefFrame = 0;', 'struct QaReliefFrameUniform { x: u32, }',
    '@group(0) @binding(19) var<uniform> foreign: vec4u;', '@binding(19) @group(0) var<uniform> foreign: vec4u;']) {
    const stage = structuredClone(stages[0]); stage.code += '\n' + extra;
    const before = structuredClone(stage);
    assert.throws(() => build(stage), /collision/);
    assert.deepEqual(stage, before);
  }
  const stage = structuredClone(stages[0]);
  stage.bindGroups[0].entries.push({ binding: 19, visibility: 4, buffer: { type: 'uniform' } });
  assert.throws(() => build(stage), /layout collision/);
  const commented = structuredClone(stages[0]);
  commented.code += '\n// qaReliefFrame QaReliefFrameUniform @group(0) @binding(19)\n';
  assert.doesNotThrow(() => build(commented));
});

test('frame constructor and struct mutants fail closed; this is not a metadata math rewrite', () => {
  for (const [before, after] of [['let f = descriptor + 4u;', 'let f = descriptor + 8u;'],
    ['globalReliefPointVector(f + 28u)', 'globalReliefPointVector(f + 24u)'],
    ['gradient: vec4f, contract: vec4f,', 'gradient: vec4f, contract: vec3f,'],
    ['var<storage, read> globalRelief:', 'var<storage, read_write> globalRelief:']]) {
    const stage = structuredClone(stages[0]);
    assert.ok(stage.code.includes(before)); stage.code = stage.code.replace(before, after);
    assert.throws(() => build(stage), /canonical/);
  }
});

test('malformed stages and incompatible binding18 layouts reject', () => {
  for (const stage of [null, {}, { ...stages[0], entryPoint: 'missing' }, { ...stages[0], bindGroups: [] }]) assert.throws(() => build(stage));
  for (const edit of [g => { g[0].entries = g[0].entries.filter(e => e.binding !== 18); },
    g => { g[0].entries.push(structuredClone(g[0].entries.find(e => e.binding === 18))); },
    g => { g[0].entries.find(e => e.binding === 18).buffer.type = 'storage'; },
    g => { g[0].entries.find(e => e.binding === 18).buffer.hasDynamicOffset = true; },
    g => { g[0].entries.find(e => e.binding === 18).buffer.hasDynamicOffset = 1; },
    g => { g[0].entries.find(e => e.binding === 18).visibility = -1; }]) {
    const stage = structuredClone(stages[0]); edit(stage.bindGroups);
    const before = structuredClone(stage);
    assert.throws(() => build(stage), /layout/); assert.deepEqual(stage, before);
  }
});

function field(version = 3, descriptor = 16, words = 56) {
  const bytes = Buffer.alloc(words * 4, 0xa5);
  bytes.writeFloatLE(version, 0); bytes.writeFloatLE(descriptor, 60);
  return bytes;
}

test('v3/v4 packing copies exact actor frame bits and zero padding without numeric reencoding', () => {
  for (const version of [3, 4]) {
    const bytes = field(version);
    const patterns = [0, 0x80000000, 0x7fc0a111, 0x7f800001, 0x7f800000, 0xff800000, 0xffffffff, 0x3f800000];
    for (let i = 0; i < 32; i++) bytes.writeUInt32LE(patterns[i % patterns.length], (16 + 4 + i) * 4);
    const before = Buffer.from(bytes), packed = packReliefFrameUniform(bytes);
    assert.ok(Buffer.isBuffer(packed)); assert.equal(packed.length, 144);
    assert.equal(packed.readUInt32LE(0), 16);
    assert.ok(packed.subarray(4, 16).every(value => value === 0));
    assert.ok(packed.subarray(16).equals(bytes.subarray(20 * 4, 52 * 4)));
    assert.deepEqual(bytes, before);
    bytes.fill(0); assert.ok(packed.subarray(16).equals(before.subarray(80, 208)));
  }
});

test('nonzero byte offsets and later actor descriptors pack the selected actor, never camera data', () => {
  const bytes = field(4, 32, 100);
  bytes.fill(0x55, 36 * 4, 68 * 4);
  bytes.writeFloatLE(72, (32 + 37) * 4); // Camera pointer must not redirect actor-frame packing.
  const wrapped = Buffer.concat([Buffer.alloc(7), bytes, Buffer.alloc(9)]);
  const input = new Uint8Array(wrapped.buffer, wrapped.byteOffset + 7, bytes.length);
  const packed = packReliefFrameUniform(input);
  assert.equal(packed.readUInt32LE(0), 32);
  assert.ok(packed.subarray(16).every(value => value === 0x55));
});

test('field type, size, version and complete forty-word descriptor bounds fail closed', () => {
  for (const bytes of [null, {}, new Float32Array(64), new DataView(new ArrayBuffer(256)), Buffer.alloc(0),
    Buffer.alloc(63), Buffer.alloc(65), Buffer.alloc(32 * 1024 * 1024 + 4), new Uint8Array(new SharedArrayBuffer(256))]) {
    assert.throws(() => packReliefFrameUniform(bytes), /bounded/);
  }
  for (const version of [1, 2, 3.5, 0, NaN, Infinity]) assert.throws(() => packReliefFrameUniform(field(version)), /v3\/v4/);
  for (const descriptor of [NaN, Infinity, -Infinity, -1, -0, 15, 16.5, 17, 0xffffffff]) {
    assert.throws(() => packReliefFrameUniform(field(3, descriptor)), /descriptor/);
  }
  assert.throws(() => packReliefFrameUniform(field(3, 16, 55)), /descriptor/);
  assert.equal(packReliefFrameUniform(field(3, 16, 56)).length, 144, 'exact end boundary is valid');
  const largest = field(3, 32 * 1024 * 1024 / 4 - 40, 32 * 1024 * 1024 / 4);
  assert.equal(packReliefFrameUniform(largest).readUInt32LE(0), largest.readFloatLE(60));
});
