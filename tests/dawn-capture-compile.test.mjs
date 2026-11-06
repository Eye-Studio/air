import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, parseArgs, validateMetadata, readCaptureMetadata, requiredLimits, compileStage } from '../tools/dawn-capture-compile.mjs';
import { createHash } from 'node:crypto';

test('root-local compiler mode is explicit, dump-only and constrained to bodyQuery/d3d12', () => {
  const modulePath = process.platform === 'win32' ? 'C:/dawn/index.js' : '/dawn/index.js';
  const args = ['input.airspc', 'd3d12', 'bodyQuery', modulePath, '--dump-shaders', '--root-context'];
  assert.equal(parseArgs(args).rootContext, true);
  assert.equal(parseArgs(args).dumpShaders, true);
  assert.equal(parseArgs(args.slice(0, 4)).rootContext, undefined);
  for (const bad of [args.with(1, 'vulkan'), args.with(2, 'specularSolarLighting'),
    args.with(4, '--root-context'), args.slice(0, 5).with(4, '--root-context'), [...args, '--root-context']]) {
    assert.throws(() => parseArgs(bad));
  }
});

const groups = [{ entries: [{ binding: 0, visibility: 4, buffer: { type: 'read-only-storage' } },
  { binding: 1, visibility: 4, texture: { sampleType: 'unfilterable-float' } }] }];
function metadata() {
  return { schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' },
    manifest: { stages: STAGES.map(id => ({ id, entryPoint: 'specularMain', code: `// ${id}\n@compute @workgroup_size(1) fn specularMain() {}`, bindGroups: structuredClone(groups) })) } };
}
function reader(meta = metadata(), extra = 0, mutateHeader = () => {}) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(1024, 12); mutateHeader(header);
  const bytes = Buffer.concat([header, json]);
  const reads = []; let closed = false, opened = 0;
  return { json, reads, get closed() { return closed; }, get opened() { return opened; },
    open: async () => { opened++; return {
      stat: async () => ({ size: bytes.length + 1024 + extra, isFile: () => true }),
      read: async (target, offset, length, position) => {
        reads.push([position, length]); assert.ok(position + length <= bytes.length, 'never read payload');
        const count = Math.min(length, 37); bytes.copy(target, offset, position, position + count); return { bytesRead: count };
      }, close: async () => { closed = true; },
    }; } };
}
test('single-handle metadata-only bounded reader hashes exact metadata/source', async () => {
  const io = reader(); const c = await readCaptureMetadata('unused', STAGES[0], io.open);
  assert.equal(c.metadataSHA256, createHash('sha256').update(io.json).digest('hex'));
  assert.equal(c.selectedCodeSHA256, createHash('sha256').update(c.stage.code).digest('hex'));
  assert.equal(c.payloadBytes, 1024); assert.equal(io.opened, 1); assert.equal(io.closed, true);
  assert.equal(c.captureSHA256, undefined);
});
test('framing rejects oversized metadata and nonexact stat extent before metadata reads', async () => {
  for (const io of [reader(metadata(), 1), reader(metadata(), -1), reader(metadata(), 0, h => h.writeUInt32LE(16777217, 8)),
    reader(metadata(), 0, h => h.write('BADMAGIC'))]) {
    await assert.rejects(readCaptureMetadata('unused', STAGES[0], io.open));
    assert.equal(io.reads.length, 1); assert.equal(io.closed, true);
  }
});
test('canonical metadata and every stage layout are checked', () => {
  for (const mutate of [m => m.schemaVersion++, m => m.kind = 'bad', m => m.qaDiagnostic = true,
    m => m.validationErrors.push('bad'), m => m.transport.plan.recordStride = 1104,
    m => m.transport.passGrouping = 'split', m => m.manifest.stages.reverse(),
    m => m.manifest.stages[4].entryPoint = 'other', m => m.manifest.stages[4].code = '',
    m => m.manifest.stages[4].bindGroups[0].entries.push({ binding: 0, visibility: 4, buffer: {} }),
    m => m.manifest.stages[4].bindGroups[0].entries[0].buffer.type = 'bad']) {
    const m = metadata(); mutate(m); assert.throws(() => validateMetadata(m, STAGES[0]));
  }
});
test('CLI rejects unknown stage/backend and URL/relative modules', () => {
  for (const args of [[], ['x', 'metal', STAGES[0], '/tmp/index.js'], ['x', 'vulkan', 'bad', '/tmp/index.js'],
    ['x', 'vulkan', STAGES[0], 'file:///tmp/index.js'], ['x', 'vulkan', STAGES[0], './index.js']]) assert.throws(() => parseArgs(args));
});
test('invalid storage formats are rejected by metadata reader before GPU access', async () => {
  for (const format of ['r32unorm', 'rgba8float', 'rgba16unorm', 'rg32snorm', 'bgra8unorm']) {
    const meta = metadata();
    meta.manifest.stages[0].bindGroups[0].entries.push({ binding: 2, visibility: 4, storageTexture: { format } });
    const io = reader(meta);
    await assert.rejects(readCaptureMetadata('unused', STAGES[0], io.open), /Invalid storage format/);
    assert.equal(io.closed, true);
  }
  for (const format of ['rgba16float', 'rgba32float']) {
    const meta = metadata();
    meta.manifest.stages[0].bindGroups[0].entries.push({ binding: 2, visibility: 4, storageTexture: { format } });
    assert.doesNotThrow(() => validateMetadata(meta, STAGES[0]));
  }
});
const limits = { maxStorageBuffersPerShaderStage: 20, maxStorageTexturesPerShaderStage: 20,
  maxSampledTexturesPerShaderStage: 20, maxUniformBuffersPerShaderStage: 20, maxSamplersPerShaderStage: 20 };
function mock(mode) {
  const calls = []; let lose;
  const device = {
    lost: new Promise(resolve => { lose = resolve; }),
    addEventListener: (_, fn) => { device.event = fn; }, removeEventListener: () => {},
    pushErrorScope: s => calls.push(['scope', s]), popErrorScope: async () => mode === 'validation' ? { message: 'bad layout' } : null,
    createBindGroupLayout: d => { calls.push(['group', d]); return d; }, createPipelineLayout: d => d,
    createShaderModule: d => { calls.push(['source', d]); return { getCompilationInfo: async () => ({ messages: mode === 'diagnostic' ? [{ type: 'error', message: 'bad WGSL' }] : [] }) }; },
    createComputePipelineAsync: async d => { calls.push(['pipeline', d]);
      if (mode === 'reject') throw Error('pipeline rejected');
      if (mode === 'uncaptured') device.event({ error: { message: 'uncaptured' } });
      if (mode === 'lost') lose({ reason: 'unknown', message: 'lost early' });
      return {}; },
    destroy: () => { calls.push(['destroy']); lose(mode === 'late-lost' ? { reason: 'unknown', message: 'late hardware failure' } : { reason: 'destroyed' }); },
  };
  const adapter = { info: { isFallbackAdapter: mode === 'unknown' ? undefined : mode === 'fallback', vendor: 'mock-vendor', description: 'mock hardware' }, limits,
    requestDevice: async d => { calls.push(['device', d]); return device; } };
  return { calls, gpu: { requestAdapter: async d => { calls.push(['adapter', d]); return adapter; } } };
}
test('minimum count-derived limits, exact descriptors/source and no features', async () => {
  const stage = metadata().manifest.stages[0], m = mock();
  const result = await compileStage(m.gpu, stage);
  assert.equal(result.ok, true); assert.equal(result.compileOnly, true); assert.equal(result.image, false); assert.equal(result.fps, null);
  assert.deepEqual(m.calls.find(c => c[0] === 'adapter')[1], { forceFallbackAdapter: false, powerPreference: 'high-performance' });
  assert.deepEqual(result.adapterInfo, { isFallbackAdapter: false, vendor: 'mock-vendor', description: 'mock hardware' });
  assert.deepEqual(m.calls.find(c => c[0] === 'device')[1], { requiredLimits: requiredLimits(stage, limits) });
  assert.equal(result.requiredLimits.maxStorageBuffersPerShaderStage, 1);
  assert.equal(result.requiredLimits.maxSampledTexturesPerShaderStage, 1);
  assert.equal(m.calls.find(c => c[0] === 'group')[1], stage.bindGroups[0]);
  assert.equal(m.calls.find(c => c[0] === 'source')[1].code, stage.code);
  assert.equal(m.calls.find(c => c[0] === 'pipeline')[1].compute.entryPoint, stage.entryPoint);
  assert.equal(m.calls.at(-1)[0], 'destroy');
  assert.throws(() => requiredLimits(stage, { ...limits, maxStorageBuffersPerShaderStage: 0 }), /Unsupported/);
});
test('diagnostics, scope, uncaptured errors, device loss and pipeline rejection fail with cleanup', async () => {
  for (const mode of ['diagnostic', 'validation', 'uncaptured', 'lost', 'reject']) {
    const m = mock(mode), result = await compileStage(m.gpu, metadata().manifest.stages[0]);
    assert.equal(result.ok, false, mode); assert.equal(m.calls.at(-1)[0], 'destroy', mode);
  }
  for (const mode of ['fallback', 'unknown']) {
    const m = mock(mode); await assert.rejects(compileStage(m.gpu, metadata().manifest.stages[0]), /Hardware/);
    assert.equal(m.calls.some(c => c[0] === 'device'), false);
  }
});
test('genuine late loss during destroy affects final ok; deliberate destruction does not', async () => {
  const late = await compileStage(mock('late-lost').gpu, metadata().manifest.stages[0]);
  assert.equal(late.ok, false);
  assert.match(late.errors.join('\n'), /Device lost: unknown: late hardware failure/);
  const deliberate = await compileStage(mock().gpu, metadata().manifest.stages[0]);
  assert.equal(deliberate.ok, true);
  assert.deepEqual(deliberate.errors, []);
});
