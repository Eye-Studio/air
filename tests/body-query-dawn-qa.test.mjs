import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneBufferParts, packBodyQueryBytes, bodyQueryReferenceSource,
  executeBodyQueryQa } from '../tools/body-query-dawn-qa.mjs';
import { rayRecordLayout } from '../tools/exact-relief-rays.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const ids = ['group0:0', 'group0:16', 'group0:18'];
function scene() {
  return { inputs: ids.map((id, i) => ({ id, descriptor: { kind: 'buffer', offset: 0, size: 16 },
    parts: [{ offset: i * 16, byteLength: 16 }] })) };
}

test('sceneBufferParts selects exact required buffers without mutating metadata', () => {
  const metadata = scene();
  metadata.inputs.reverse();
  metadata.inputs.push({ id: 'unrelated', descriptor: { kind: 'texture' } });
  const before = structuredClone(metadata);
  assert.deepEqual(sceneBufferParts(metadata, 48), ids.map((id, i) => ({ id, offset: i * 16, size: 16 })));
  assert.deepEqual(metadata, before);
});

test('optional sky scene inputs remain a bounded explicit allowlist', () => {
  const metadata = scene();
  metadata.inputs.push({ id: 'group0:1', descriptor: { kind: 'buffer', offset: 0, size: 16 }, parts: [{ offset: 48, byteLength: 16 }] });
  assert.deepEqual(sceneBufferParts(metadata, 64, ['group0:1']), [{ id: 'group0:1', offset: 48, size: 16 }]);
  for (const ids of [[], null, new Array(2), ['group0:0', 'group0:0'], ['group0:2'],
    ['group0:0', 'group0:1', 'group0:6', 'group0:16', 'group0:18', 'group0:99'],
    [new String('group0:0')]]) assert.throws(() => sceneBufferParts(metadata, 64, ids), /Bounded scene input IDs/);
});

test('sceneBufferParts rejects missing and duplicate selected inputs', () => {
  assert.throws(() => sceneBufferParts({}, 48), /Captured inputs/);
  for (const id of ids) {
    const missing = scene();
    missing.inputs = missing.inputs.filter(input => input.id !== id);
    assert.throws(() => sceneBufferParts(missing, 48), /Unique scene input/);
    const duplicate = scene();
    duplicate.inputs.push(structuredClone(duplicate.inputs.find(input => input.id === id)));
    assert.throws(() => sceneBufferParts(duplicate, 48), /Unique scene input/);
  }
});

test('sceneBufferParts rejects invalid descriptors, sizes and part counts', () => {
  const changes = [
    input => { input.descriptor.kind = 'texture'; },
    input => { input.descriptor.offset = 4; },
    input => { input.descriptor = null; },
    ...[0, -4, 15, 16.5, NaN, Infinity, 32 * 1024 * 1024 + 4].map(size => input => { input.descriptor.size = size; }),
    input => { input.parts = []; },
    input => { input.parts.push({ ...input.parts[0] }); },
    input => { delete input.parts; },
  ];
  for (const change of changes) {
    const metadata = scene();
    change(metadata.inputs[0]);
    assert.throws(() => sceneBufferParts(metadata, 48), /Bounded scene buffer/);
  }
});

test('sceneBufferParts rejects unaligned, truncated and invalid payload extents', () => {
  for (const offset of [-4, 1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 36]) {
    const metadata = scene();
    metadata.inputs[0].parts[0].offset = offset;
    assert.throws(() => sceneBufferParts(metadata, 48), /payload extent/);
  }
  for (const byteLength of [0, 12, 20, undefined]) {
    const metadata = scene();
    metadata.inputs[0].parts[0].byteLength = byteLength;
    assert.throws(() => sceneBufferParts(metadata, 48), /payload extent/);
  }
  assert.throws(() => sceneBufferParts(scene(), 47), /payload extent/);
  assert.throws(() => sceneBufferParts(scene(), -1), /payload extent/);
});

const layout = { recordStride: 384, isSpecularOffset: 0, applyReflectionOffset: 16,
  originOffset: 64, directionOffset: 80 };

test('packBodyQueryBytes copies selected raw bits in requested order and zeros padding', () => {
  const storage = Buffer.alloc(2 * 384 + 16, 0xab);
  const raw = storage.subarray(8, storage.length - 8);
  const values = [0x80000000, 0x00000000, 0x7fc12345, 0x3f800001, 0xbf800000, 0x7f800000];
  for (let record = 0; record < 2; record++) {
    for (let i = 0; i < 6; i++) raw.writeUInt32LE(values[(i + record) % 6], record * 384 + (i < 3 ? 64 + i * 4 : 80 + (i - 3) * 4));
  }
  const before = Buffer.from(raw);
  const packed = packBodyQueryBytes(raw, [{ index: 1 }, { index: 0 }], layout);
  assert.ok(packed instanceof Uint8Array);
  assert.equal(packed.length, 64);
  for (const [output, record] of [1, 0].entries()) {
    assert.deepEqual(Buffer.from(packed.subarray(output * 32, output * 32 + 12)), raw.subarray(record * 384 + 64, record * 384 + 76));
    assert.deepEqual(Buffer.from(packed.subarray(output * 32 + 16, output * 32 + 28)), raw.subarray(record * 384 + 80, record * 384 + 92));
    assert.deepEqual([...packed.subarray(output * 32 + 12, output * 32 + 16)], [0, 0, 0, 0]);
    assert.deepEqual([...packed.subarray(output * 32 + 28, output * 32 + 32)], [0, 0, 0, 0]);
  }
  assert.equal(Buffer.from(packed).readUInt32LE(32), 0x80000000);
  assert.deepEqual(raw, before);
  raw.fill(0);
  assert.equal(Buffer.from(packed).readUInt32LE(32), 0x80000000);
});

test('packBodyQueryBytes rejects invalid ray counts, indices and field offsets', () => {
  const raw = Buffer.alloc(384);
  for (const rays of [[], null, new Array(65537).fill({ index: 0 })]) {
    assert.throws(() => packBodyQueryBytes(raw, rays, layout), /Bounded exact rays/);
  }
  assert.throws(() => packBodyQueryBytes(new Uint8Array(384), [{ index: 0 }], layout), /Bounded exact rays/);
  for (const index of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => packBodyQueryBytes(raw, [{ index }], layout), /Valid record index/);
  }
  assert.throws(() => packBodyQueryBytes(raw, [{ index: 1 }], layout), /Ray byte extent/);
  assert.throws(() => packBodyQueryBytes(raw.subarray(0, 91), [{ index: 0 }], layout), /Ray byte extent/);
  for (const name of ['originOffset', 'directionOffset']) {
    for (const offset of [-4, 1, 0.5, 376, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => packBodyQueryBytes(raw, [{ index: 0 }], { ...layout, [name]: offset }), /Ray byte extent/);
    }
  }
});

test('reference uses actual derived Prepare ABI and preserves all source outside the entry', async () => {
  const loaded = await loadRayTransport('specular');
  const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
    maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
    reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
    solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
  });
  const actualLayout = rayRecordLayout(loaded.builder, graph.files['specular-prepare.wgsl']);
  assert.deepEqual(actualLayout, layout);
  const selector = loaded.window.EngineWgslModuleSelector;
  const source = graph.files['specular-solar-lighting.wgsl'];
  const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
  // Source-only descriptors; the factory retains those needed by the canonical root.
  for (const [, group, binding] of selector.maskStageComments(source).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)) {
    groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4, buffer: { type: 'read-only-storage' } });
  }
  const stage = buildBodyQueryStage(source, selector, groups);
  const entry = selector.functionRange(stage.code, 'bodyQueryMain');
  const result = bodyQueryReferenceSource(stage, selector, actualLayout);
  const replacement = selector.functionRange(result.code, 'bodyQueryMain');
  assert.equal(result.code.slice(0, replacement.start), stage.code.slice(0, entry.start));
  assert.equal(result.code.slice(replacement.end), stage.code.slice(entry.end));
  assert.equal(selector.functionRange(result.code, 'intersectGravityBody').text,
    selector.functionRange(stage.code, 'intersectGravityBody').text);
  assert.equal(result.bindGroups, stage.bindGroups);
  assert.equal(result.manifest, stage.manifest);
  assert.equal(result.entryPoint, stage.entryPoint);
  assert.match(replacement.text, /min\(arrayLength\(&bodyQueryResults\), arrayLength\(&bodyQueries\) \/ 12u\)/);
  assert.ok(replacement.text.indexOf('if (gid.x >= count)') < replacement.text.indexOf('bodyQueries[base]'));
  assert.match(replacement.text, /let base = gid\.x \* 12u/);
  assert.match(replacement.text, /flags\.origin\.x < 0\.5 \|\| flags\.direction\.x < 0\.5/);
  assert.match(replacement.text, /bodyQueryResults\[gid\.x\] = -2\.0/);
  assert.match(replacement.text, /let ray = bodyQueries\[base \+ 2u\]/);
  assert.match(replacement.text, /intersectGravityBody\(ray\.origin, ray\.direction\)/);
  for (const name of Object.keys(layout)) {
    assert.throws(() => bodyQueryReferenceSource(stage, selector, { ...actualLayout, [name]: actualLayout[name] + 4 }), /Audited Prepare ABI/);
  }
});

function failingQaMock({ rejectScope = false, lateLoss = false } = {}) {
  const calls = [];
  let resolveLost;
  const device = {
    lost: new Promise(resolve => { resolveLost = resolve; }),
    addEventListener(name, listener) { calls.push(['add', name, listener]); },
    removeEventListener(name, listener) { calls.push(['remove', name, listener]); },
    pushErrorScope(filter) { calls.push(['push', filter]); },
    async popErrorScope() {
      calls.push(['pop']);
      if (rejectScope) throw Error('mock scope rejection');
      return null;
    },
    createBindGroupLayout() { return {}; }, createPipelineLayout() { return {}; },
    createShaderModule() { calls.push(['compile']); throw Error('mock compile failure'); },
    createBuffer() { assert.fail('No scene or batch allocation expected'); },
    queue: {
      onSubmittedWorkDone() {
        calls.push(['completion']);
        return Promise.reject(Error('mock fence rejection'));
      },
      submit() { assert.fail('No submission expected'); },
    },
    destroy() {
      calls.push(['destroy']);
      queueMicrotask(() => resolveLost({ reason: lateLoss ? 'unknown' : 'destroyed', message: 'mock late loss' }));
    },
  };
  const limits = Object.fromEntries(['maxStorageBuffersPerShaderStage', 'maxStorageTexturesPerShaderStage',
    'maxSampledTexturesPerShaderStage', 'maxUniformBuffersPerShaderStage', 'maxSamplersPerShaderStage'].map(key => [key, 8]));
  const gpu = { async requestAdapter() { return {
    info: { isFallbackAdapter: false, vendor: 'CPU mock' }, limits,
    async requestDevice() { return device; },
  }; } };
  const fixture = { query: { code: 'mock source', entryPoint: 'bodyQueryMain', bindGroups: [{ entries: [] }] } };
  return { gpu, fixture, calls };
}

for (const extraFailures of [false, true]) {
  test(`pre-allocation failure observes rejecting cleanup fence${extraFailures ? ', rejected scope and late loss' : ''}`, async () => {
    const mock = failingQaMock({ rejectScope: extraFailures, lateLoss: extraFailures });
    const unhandled = [];
    const observe = error => unhandled.push(error);
    process.on('unhandledRejection', observe);
    try {
      const result = await executeBodyQueryQa(mock.gpu, mock.fixture);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(result.ok, false);
      assert.ok(result.errors.includes('Error: mock compile failure'));
      assert.ok(result.errors.includes('Queue completion: Error: mock fence rejection'));
      assert.equal(result.errors.length, extraFailures ? 4 : 2);
      if (extraFailures) {
        assert.ok(result.errors.includes('Validation scope: Error: mock scope rejection'));
        assert.ok(result.errors.includes('Device lost: unknown: mock late loss'));
      }
      assert.deepEqual(unhandled, []);
      assert.equal(mock.calls.filter(([name]) => name === 'destroy').length, 1);
      assert.deepEqual(mock.calls.map(([name]) => name), ['add', 'push', 'compile', 'pop', 'completion', 'destroy', 'remove']);
      assert.equal(mock.calls[0][2], mock.calls.at(-1)[2]);
      assert.ok(JSON.stringify(result).startsWith('{"ok":'));
      assert.equal(result.sourceMode, 'body-query-runtime-qa');
      assert.equal(result.compileOnly, false);
      assert.equal(result.wholeSceneQualityAccepted, false);
      assert.equal(result.performanceAccepted, false);
    } finally {
      process.removeListener('unhandledRejection', observe);
    }
  });
}
