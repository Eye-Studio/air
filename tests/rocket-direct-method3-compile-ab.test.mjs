import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import {
  BACKEND,
  DEFAULT_DEADLINE_MS,
  MAX_DEADLINE_MS,
  OPEN_RUNTIME_GATES,
  PINNED_CANDIDATE_SHA256,
  PINNED_GENERIC_SHA256,
  SCOPE,
  assertExistingDawnEntry,
  assertHardwareAdmission,
  assertPinnedSources,
  compileDirectLightingVariant,
  directLightingBindGroupDescriptors,
  parseArgs,
  runCompileAbChild,
  runWithWatchdog,
} from '../tools/rocket-direct-method3-compile-ab.mjs';

function fakeDawnIndex() {
  const dir = mkdtempSync(join(tmpdir(), 'air-compile-ab-'));
  const path = join(dir, 'index.js');
  writeFileSync(path, 'export const create=()=>({});export const globals={};\n');
  return { dir, path };
}

test('opt-in parseArgs requires admit flag, absolute existing Dawn index.js, and bounded deadline', () => {
  const { dir, path } = fakeDawnIndex();
  try {
    assert.throws(() => parseArgs([path]), /--admit-compile-ab/);
    assert.throws(() => parseArgs(['--admit-compile-ab', 'relative/index.js']), /Absolute/);
    assert.throws(() => parseArgs(['--admit-compile-ab', join(dir, 'missing', 'index.js')]), /Existing/);
    assert.throws(() => parseArgs(['--admit-compile-ab', path, '--deadline-ms', String(MAX_DEADLINE_MS + 1)]), /deadline/);
    assert.throws(() => parseArgs(['--admit-compile-ab', path, 'extra']), /Usage/);
    const ok = parseArgs(['--admit-compile-ab', path, '--deadline-ms', '120000']);
    assert.equal(ok.admitted, true);
    assert.equal(ok.dawnEntry, path);
    assert.equal(ok.backend, BACKEND);
    assert.equal(ok.deadlineMs, 120000);
    assert.equal(parseArgs(['--admit-compile-ab', path]).deadlineMs, DEFAULT_DEADLINE_MS);
    assert.equal(assertExistingDawnEntry(path), path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows D3D12 RTX 3060 Ti hardware guard refuses mismatch', () => {
  assert.throws(() => assertHardwareAdmission({
    platform: 'linux', backend: 'd3d12',
    adapterInfo: { isFallbackAdapter: false, description: 'NVIDIA GeForce RTX 3060 Ti' },
  }), /Windows/);
  assert.throws(() => assertHardwareAdmission({
    platform: 'win32', backend: 'vulkan',
    adapterInfo: { isFallbackAdapter: false, description: 'NVIDIA GeForce RTX 3060 Ti' },
  }), /D3D12/);
  assert.throws(() => assertHardwareAdmission({
    platform: 'win32', backend: 'd3d12',
    adapterInfo: { isFallbackAdapter: true, description: 'NVIDIA GeForce RTX 3060 Ti' },
  }), /non-fallback/);
  assert.throws(() => assertHardwareAdmission({
    platform: 'win32', backend: 'd3d12',
    adapterInfo: { isFallbackAdapter: false, description: 'NVIDIA GeForce RTX 3070' },
  }), /3060 Ti/);
  const ok = assertHardwareAdmission({
    platform: 'win32', backend: 'd3d12',
    adapterInfo: { isFallbackAdapter: false, description: 'NVIDIA GeForce RTX 3060 Ti' },
  });
  assert.equal(ok.backend, 'd3d12');
  assert.match(ok.adapterInfo.description, /3060 Ti/);
});

test('SHA pins refuse mismatch and match witness constants', () => {
  assert.equal(PINNED_GENERIC_SHA256, '6cdc2ae7b4db8b482295ed0328c0cf2e89fe367b406f3e7239a00d0c1d1f5d4e');
  assert.equal(PINNED_CANDIDATE_SHA256, '53fae2391a12af16cb7ece0d801e2d3497a562f997f327d8e6b914837976788a');
  assert.throws(() => assertPinnedSources({
    generic: { sha256: '0'.repeat(64), source: 'generic' },
    candidate: { sha256: PINNED_CANDIDATE_SHA256, source: 'candidate' },
  }), /generic SHA pin mismatch/);
  assert.throws(() => assertPinnedSources({
    generic: { sha256: PINNED_GENERIC_SHA256, source: 'generic' },
    candidate: { sha256: '1'.repeat(64), source: 'candidate' },
  }), /candidate SHA pin mismatch/);
});

test('Direct Lighting bind groups reuse getProResourceContracts scene+shade plus write continuation', async () => {
  const { loadDirectLightingBindGroups } = await import('../tools/rocket-direct-method3-compile-ab.mjs');
  const { contracts, bindGroups, passId, entryPoint } = await loadDirectLightingBindGroups();
  assert.equal(passId, 'directLighting');
  assert.equal(entryPoint, 'directMain');
  assert.equal(contracts.passLayouts.direct, 'shade');
  assert.equal(bindGroups.length, 3);
  assert.equal(JSON.stringify(bindGroups[0].entries), JSON.stringify(contracts.sceneLayout));
  assert.equal(JSON.stringify(bindGroups[1].entries), JSON.stringify(contracts.layouts.shade));
  assert.equal(bindGroups[2].entries[0].buffer.type, 'storage');
  assert.equal(bindGroups[2].entries[1].buffer.hasDynamicOffset, true);
  assert.throws(() => directLightingBindGroupDescriptors({
    schemaVersion: 1, passLayouts: { direct: 'primary' }, sceneLayout: [], layouts: {},
  }), /shade/);
});

test('compile variant records distinct module/pipeline timings without encode/dispatch', async () => {
  const calls = [];
  const device = {
    pushErrorScope() {},
    async popErrorScope() { return null; },
    createBindGroupLayout(d) { calls.push(['bgl', d.label]); return d; },
    createPipelineLayout(d) { calls.push(['pll', d.label]); return d; },
    createShaderModule(d) {
      calls.push(['module', d.label]);
      return {
        async getCompilationInfo() {
          calls.push(['info']);
          return { messages: [] };
        },
      };
    },
    async createComputePipelineAsync(d) {
      calls.push(['pipeline', d.label, d.compute.entryPoint]);
      return { label: d.label };
    },
  };
  const bindGroups = [
    { entries: [{ binding: 0, visibility: 4, buffer: { type: 'uniform' } }] },
    { entries: [{ binding: 0, visibility: 4, storageTexture: { access: 'write-only', format: 'rgba16float' } }] },
    { entries: [{ binding: 0, visibility: 4, buffer: { type: 'storage' } }] },
  ];
  const result = await compileDirectLightingVariant(device, {
    code: 'fn directMain() {}',
    entryPoint: 'directMain',
    bindGroups,
    label: 'mock-generic',
  });
  assert.equal(result.ok, true);
  assert.equal(result.compileOnly, true);
  assert.equal(result.encode, false);
  assert.equal(result.dispatch, false);
  assert.ok(Number.isFinite(result.timings.shaderModuleMs));
  assert.ok(Number.isFinite(result.timings.compilationInfoMs));
  assert.ok(Number.isFinite(result.timings.pipelineMs));
  assert.equal(result.timings.encode, undefined);
  assert.equal(result.timings.dispatch, undefined);
  assert.deepEqual(calls.map((c) => c[0]), ['bgl', 'bgl', 'bgl', 'pll', 'module', 'info', 'pipeline']);
});

test('child runner sequential A/B uses pins, hardware guard, and never claims cold cache', async () => {
  const { dir, path } = fakeDawnIndex();
  try {
    const report = await runCompileAbChild({
      dawnEntry: path,
      platform: 'win32',
      importModule: async () => ({
        create: () => ({}),
        globals: {},
      }),
      createOptions: () => ['backend=d3d12'],
      loadBindGroups: async () => ({
        contracts: {
          schemaVersion: 1,
          passLayouts: { direct: 'shade' },
          sceneLayout: [{ binding: 0, visibility: 4, buffer: { type: 'uniform' } }],
          layouts: { shade: [{ binding: 0, visibility: 4, storageTexture: { access: 'write-only', format: 'rgba16float' } }] },
        },
        bindGroups: [
          { entries: [{ binding: 0, visibility: 4, buffer: { type: 'uniform' } }] },
          { entries: [{ binding: 0, visibility: 4, storageTexture: { access: 'write-only', format: 'rgba16float' } }] },
          { entries: [
            { binding: 0, visibility: 4, buffer: { type: 'storage' } },
            { binding: 1, visibility: 4, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } },
          ] },
        ],
        passId: 'directLighting',
        entryPoint: 'directMain',
      }),
      resolveSources: async () => ({
        pins: {
          generic: { sha256: PINNED_GENERIC_SHA256, bytes: 10 },
          candidate: { sha256: PINNED_CANDIDATE_SHA256, bytes: 8 },
        },
        genericSource: 'generic-src',
        candidateSource: 'candidate-src',
        activeProfiles: { passId: 'directLighting' },
      }),
      withRuntime: async (_gpu, run) => run({
        async requestAdapter() {
          return {
            info: {
              isFallbackAdapter: false,
              description: 'NVIDIA GeForce RTX 3060 Ti',
              device: 'nvidia-geforce-rtx-3060-ti',
              vendor: 'nvidia',
            },
            limits: {
              maxStorageBuffersPerShaderStage: 8,
              maxStorageTexturesPerShaderStage: 8,
              maxSampledTexturesPerShaderStage: 16,
              maxUniformBuffersPerShaderStage: 12,
              maxSamplersPerShaderStage: 16,
            },
            async requestDevice({ requiredLimits }) {
              assert.equal(requiredLimits.maxStorageBuffersPerShaderStage, 1);
              const order = [];
              let resolveLost;
              const lost = new Promise((resolve) => { resolveLost = resolve; });
              return {
                addEventListener() {},
                removeEventListener() {},
                destroy() { resolveLost({ reason: 'destroyed', message: 'ok' }); },
                lost,
                pushErrorScope() {},
                async popErrorScope() { return null; },
                createBindGroupLayout(d) { return d; },
                createPipelineLayout(d) { return d; },
                createShaderModule({ code, label }) {
                  order.push(code);
                  return {
                    label,
                    async getCompilationInfo() { return { messages: [] }; },
                  };
                },
                async createComputePipelineAsync({ label }) {
                  return { label, order: order.slice() };
                },
              };
            },
          };
        },
      }),
    });
    assert.equal(report.ok, true);
    assert.equal(report.compileOnly, true);
    assert.equal(report.claimColdCache, false);
    assert.equal(report.encode, false);
    assert.equal(report.dispatch, false);
    assert.equal(report.artifactsWritten, false);
    assert.equal(report.liveBrowser, false);
    assert.match(SCOPE, /not cold-cache/);
    assert.match(report.note, /not cold-cache/);
    assert.equal(report.variants.generic.label, 'generic-directLighting');
    assert.equal(report.variants.candidate.label, 'candidate-method3-directLighting');
    assert.ok(report.variants.generic.timings.shaderModuleMs !== undefined);
    assert.ok(report.variants.candidate.timings.pipelineMs !== undefined);
    assert.ok(OPEN_RUNTIME_GATES.every((g) => report.openRuntimeGates.includes(g)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parent watchdog spawns --child and SIGKILLs after deadline', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = (sig) => { child.emit('close', null, sig); };
  let spawned;
  const spawnProcess = (exec, args, opts) => {
    spawned = { exec, args, opts };
    queueMicrotask(() => {});
    return child;
  };
  const pending = runWithWatchdog(['--admit-compile-ab', 'C:\\dawn\\index.js'], {
    spawnProcess,
    deadlineMs: 20,
    execPath: 'node-mock',
    scriptPath: 'tools/rocket-direct-method3-compile-ab.mjs',
  });
  await assert.rejects(pending, /watchdog exceeded/);
  assert.equal(spawned.exec, 'node-mock');
  assert.deepEqual(spawned.args.slice(0, 2), ['tools/rocket-direct-method3-compile-ab.mjs', '--child']);
  assert.equal(spawned.opts.shell, false);
});
