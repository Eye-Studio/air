import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import {
  FIXTURE_RELIEF_MODES,
  buildRocketDirectLineSplitFixture,
} from './rocket-direct-line-split-fixture.mjs';

export const COMPILE_HARNESS_REVISION = 'rocket-direct-line-compile-v1-dawn-d3d12-direct-shade';
export const DEFAULT_COMPILE_OUTPUT_ROOT = 'D:/AirBmngSeamQA/rocket-direct-line-compile-20261204';
export const PARENT_DEADLINE_MS = 180_000;
export const MAX_REPORT_JSON_BYTES = 512_000;
export const COMPILE_SCOPE =
  'Compile-only Dawn D3D12 pipeline creation for rocket direct-line split arm A or B using production getProResourceContracts scene@0 + direct shade@1 layout. Child process owns GPU; no dispatch, no driver-cache clearing, not visual or FPS acceptance.';

export const SOURCE_PATHS = Object.freeze([
  'tools/rocket-direct-line-compile.mjs',
  'tools/rocket-direct-line-split-fixture.mjs',
  'tools/dawn-runtime-owner.mjs',
  'rhi/webgpu-pro-pipelines.js',
  'tests/helpers/ray-transport.mjs',
]);

const COMPUTE = 4;

export function requiredLimitsForLayoutEntries(entries) {
  const counts = {
    maxStorageBuffersPerShaderStage: 0,
    maxStorageTexturesPerShaderStage: 0,
    maxSampledTexturesPerShaderStage: 0,
    maxUniformBuffersPerShaderStage: 0,
    maxSamplersPerShaderStage: 0,
  };
  for (const entry of entries) {
    if (!(entry.visibility & COMPUTE)) continue;
    const key = entry.buffer
      ? ((entry.buffer.type ?? 'uniform') === 'uniform' ? 'maxUniformBuffersPerShaderStage' : 'maxStorageBuffersPerShaderStage')
      : entry.storageTexture
        ? 'maxStorageTexturesPerShaderStage'
        : entry.texture
          ? 'maxSampledTexturesPerShaderStage'
          : 'maxSamplersPerShaderStage';
    counts[key]++;
  }
  return counts;
}

export async function loadProDirectCompileContracts() {
  const { loadRayTransport } = await import('../tests/helpers/ray-transport.mjs');
  const h = await loadRayTransport('direct');
  const layoutSource = await readFile(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  vm.runInContext(layoutSource, vm.createContext({ window: h.window, GPUShaderStage: { COMPUTE } }));
  const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
  assert.equal(contracts.schemaVersion, 1);
  assert.equal(contracts.sceneGroup, 0);
  assert.equal(contracts.targetGroup, 1);
  assert.equal(contracts.passLayouts.direct, 'shade');
  return { contracts, layoutSource };
}

export async function createDirectLineCompileRequest({ arm, reliefMode = FIXTURE_RELIEF_MODES.full, fixture } = {}) {
  if (arm !== 'A' && arm !== 'B') throw TypeError('arm must be A or B');
  const { contracts } = await loadProDirectCompileContracts();
  const graph = fixture ?? await buildRocketDirectLineSplitFixture({ reliefMode });
  const bindGroups = [
    { label: 'scene', entries: contracts.sceneLayout },
    { label: 'direct-shade', entries: contracts.layouts.shade },
  ];
  const stages = arm === 'A'
    ? [{ id: 'A', entryPoint: 'directMain', label: 'rocket-direct-line-split-A', code: graph.arms.A.wgsl,
        bytes: graph.arms.A.bytes }]
    : [
        { id: 'B-base', entryPoint: 'directMain', label: 'rocket-direct-line-split-B-base', code: graph.arms.B.base.wgsl,
          bytes: graph.arms.B.base.bytes },
        { id: 'B-line', entryPoint: 'directMain', label: 'rocket-direct-line-split-B-line', code: graph.arms.B.line.wgsl,
          bytes: graph.arms.B.line.bytes },
      ];
  return {
    harnessRevision: COMPILE_HARNESS_REVISION,
    fixtureHarnessRevision: graph.harnessRevision,
    reliefMode: graph.reliefMode,
    arm,
    dispatch: false,
    backend: 'd3d12',
    entryPoint: 'directMain',
    layoutKey: 'shade',
    passLayoutDirect: contracts.passLayouts.direct,
    bindGroups,
    requiredLimits: {
      scene: requiredLimitsForLayoutEntries(contracts.sceneLayout),
      shade: requiredLimitsForLayoutEntries(contracts.layouts.shade),
    },
    stages,
    shaderBytes: stages.reduce((sum, s) => sum + s.bytes, 0),
    scope: COMPILE_SCOPE,
  };
}

function parseTailFlags(rest) {
  let reliefMode = FIXTURE_RELIEF_MODES.full;
  let writeReport = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--relief-mode') {
      assert.equal(rest[++i], FIXTURE_RELIEF_MODES.schema4PointPair, 'Only explicit schema4 point-pair mode supported');
      reliefMode = FIXTURE_RELIEF_MODES.schema4PointPair;
    } else if (rest[i] === '--write-report') writeReport = true;
    else throw Error(`Unknown flag: ${rest[i]}`);
  }
  return { reliefMode, writeReport };
}

export function parseArgs(args) {
  assert.ok(Array.isArray(args), 'args required');
  if (args[0] === '--gpu-child') {
    const [, modulePath, output, backend, arm, ...rest] = args;
    assert.ok(modulePath && output && backend && arm, 'Child usage: --gpu-child ABS_DAWN_MODULE ABS_OUTPUT d3d12 A|B [flags]');
    assert.ok(isAbsolute(modulePath), 'Absolute Dawn module path required');
    assert.ok(isAbsolute(output), 'Absolute D: output directory required');
    assert.equal(backend, 'd3d12', 'Only d3d12 backend is supported');
    assert.ok(arm === 'A' || arm === 'B', 'arm must be A or B');
    const { reliefMode, writeReport } = parseTailFlags(rest);
    return { child: true, modulePath, output, backend, arm, reliefMode, writeReport };
  }
  assert.ok(args.length >= 4, 'Usage: ABS_DAWN_MODULE ABS_OUTPUT d3d12 A|B [--relief-mode schema4-point-pair-v3-v4] [--write-report]');
  const [modulePath, output, backend, arm, ...rest] = args;
  assert.ok(isAbsolute(modulePath), 'Absolute Dawn module path required');
  assert.ok(isAbsolute(output), 'Absolute D: output directory required');
  assert.equal(backend, 'd3d12');
  assert.ok(arm === 'A' || arm === 'B');
  const { reliefMode, writeReport } = parseTailFlags(rest);
  return { child: false, modulePath, output, backend, arm, reliefMode, writeReport };
}

async function compileStage(device, pipelineLayout, stage) {
  const timings = {};
  const diagnostics = [];
  const shaderStart = performance.now();
  const module = device.createShaderModule({ code: stage.code, label: stage.label });
  timings.shaderModuleMs = performance.now() - shaderStart;
  const info = await module.getCompilationInfo();
  diagnostics.push(...info.messages.map(m => ({
    type: m.type, message: m.message, lineNum: m.lineNum, linePos: m.linePos,
  })));
  if (diagnostics.some(m => m.type === 'error')) {
    return { ok: false, timings, diagnostics, stage: stage.id };
  }
  const pipelineStart = performance.now();
  await device.createComputePipelineAsync({
    layout: pipelineLayout,
    compute: { module, entryPoint: stage.entryPoint },
  });
  timings.pipelineMs = performance.now() - pipelineStart;
  return { ok: true, timings, diagnostics, stage: stage.id };
}

export async function compileDirectLineGPU(parsed, { importModule = url => import(url) } = {}) {
  const request = await createDirectLineCompileRequest({ arm: parsed.arm, reliefMode: parsed.reliefMode });
  const api = await importModule(pathToFileURL(parsed.modulePath).href);
  assert.equal(typeof api.create, 'function', 'Dawn module must export create()');
  const started = performance.now();
  let failure = null;
  let result;
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const errors = [];
    const adapterStarted = performance.now();
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    const adapterMs = performance.now() - adapterStarted;
    if (!adapter?.info || adapter.info.isFallbackAdapter !== false) {
      throw Error('Hardware adapter required (non-fallback)');
    }
    const adapterInfo = {};
    for (const key of ['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter']) {
      if (adapter.info[key] !== undefined) adapterInfo[key] = adapter.info[key];
    }
    const requiredLimits = { ...request.requiredLimits.scene };
    for (const [key, count] of Object.entries(request.requiredLimits.shade)) {
      requiredLimits[key] = Math.max(requiredLimits[key] ?? 0, count);
    }
    for (const [key, count] of Object.entries(requiredLimits)) {
      assert.ok(Number.isFinite(adapter.limits[key]) && adapter.limits[key] >= count, `Unsupported ${key}`);
    }
    const deviceStarted = performance.now();
    const device = await adapter.requestDevice({ requiredLimits });
    const deviceMs = performance.now() - deviceStarted;
    const uncaptured = e => errors.push(`Uncaptured: ${e.error?.message ?? e.error}`);
    device.addEventListener('uncapturederror', uncaptured);
    let destroying = false;
    const lost = device.lost.then(info => {
      if (!(destroying && info.reason === 'destroyed')) errors.push(`Device lost: ${info.reason}`);
    });
    try {
      device.pushErrorScope('validation');
      const sceneLayout = device.createBindGroupLayout({ entries: request.bindGroups[0].entries });
      const shadeLayout = device.createBindGroupLayout({ entries: request.bindGroups[1].entries });
      const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, shadeLayout] });
      const stageResults = [];
      for (const stage of request.stages) {
        stageResults.push(await compileStage(device, pipelineLayout, stage));
      }
      const validation = await device.popErrorScope();
      if (validation) errors.push(`Validation: ${validation.message}`);
      const ok = errors.length === 0 && stageResults.every(s => s.ok && !s.diagnostics.some(m => m.type === 'error'));
      const sum = (key) => stageResults.reduce((total, s) => total + (s.timings[key] ?? 0), 0);
      result = {
        ok,
        harnessRevision: COMPILE_HARNESS_REVISION,
        fixtureHarnessRevision: request.fixtureHarnessRevision,
        fixtureReliefMode: request.reliefMode,
        arm: parsed.arm,
        backend: 'd3d12',
        adapterInfo,
        timings: {
          adapterMs,
          deviceMs,
          stages: Object.fromEntries(stageResults.map(s => [s.stage, s.timings])),
          shaderModuleMsSum: sum('shaderModuleMs'),
          pipelineMsSum: sum('pipelineMs'),
        },
        stages: stageResults.map(s => ({ id: s.stage, ok: s.ok, diagnostics: s.diagnostics.slice(0, 32) })),
        layout: { sceneGroup: 0, targetGroup: 1, layoutKey: request.layoutKey },
        shaderBytes: request.shaderBytes,
        errors,
        compileOnly: true,
        dispatch: false,
        image: false,
        fps: null,
        scope: COMPILE_SCOPE,
        driverCacheCleared: false,
        elapsedMs: performance.now() - started,
      };
    } catch (error) {
      failure = error;
    } finally {
      destroying = true;
      device.destroy();
      await lost;
      device.removeEventListener('uncapturederror', uncaptured);
    }
  });
  if (failure) throw failure;
  if (parsed.writeReport) {
    await mkdir(parsed.output, { recursive: true });
    const body = JSON.stringify(result, null, 2);
    assert.ok(body.length <= MAX_REPORT_JSON_BYTES, 'Report exceeds bounded size');
    await writeFile(join(parsed.output, 'compile-report.json'), `${body}\n`, { flag: 'wx' });
  }
  return result;
}

/** Parent spawns an independent GPU child; no driver-cache clears. */
export async function run(args, { spawnImpl = spawn, timeoutMs = PARENT_DEADLINE_MS } = {}) {
  const parsed = parseArgs(args);
  assert.ok(!parsed.child);
  assert.ok(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= PARENT_DEADLINE_MS);
  let timedOut = false;
  let terminationRequested = false;
  let childError = null;
  const started = Date.now();
  const childArgs = [
    fileURLToPath(import.meta.url),
    '--gpu-child',
    parsed.modulePath,
    parsed.output,
    parsed.backend,
    parsed.arm,
  ];
  if (parsed.reliefMode === FIXTURE_RELIEF_MODES.schema4PointPair) {
    childArgs.push('--relief-mode', FIXTURE_RELIEF_MODES.schema4PointPair);
  }
  if (parsed.writeReport) childArgs.push('--write-report');
  const close = await new Promise(resolve => {
    let child;
    let timer;
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    try {
      child = spawnImpl(process.execPath, childArgs, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      childError = String(error);
      finish({ code: null, signal: null, stdout: '', stderr: '' });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout = (stdout + String(chunk)).slice(-262144); });
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-262144); });
    child.once('error', error => { childError = String(error); finish({ code: null, signal: null, stdout, stderr }); });
    child.once('close', (code, signal) => finish({ code, signal, stdout, stderr }));
    timer = setTimeout(() => {
      timedOut = true;
      try { terminationRequested = child.kill('SIGKILL'); } catch (error) { childError = String(error); }
      finish({ code: null, signal: 'watchdog', stdout, stderr });
    }, timeoutMs);
  });
  const parentReport = {
    passed: !timedOut && !childError && close.code === 0,
    timedOut,
    terminationRequested,
    childError,
    deadlineMs: timeoutMs,
    elapsedMs: Date.now() - started,
    arm: parsed.arm,
    reliefMode: parsed.reliefMode,
    cleanupVerifiedByParent: false,
    scope: 'Parent liveness and child exit code only; GPU evidence is child JSON on stdout.',
  };
  await mkdir(parsed.output, { recursive: true });
  await writeFile(join(parsed.output, 'parent-report.json'), `${JSON.stringify(parentReport, null, 2)}\n`, { flag: 'wx' });
  let childJson = null;
  if (close.stdout.trim()) {
    try { childJson = JSON.parse(close.stdout.trim()); } catch { /* child may have failed before JSON */ }
  }
  const envelope = { parent: parentReport, child: childJson, stderrTail: close.stderr.slice(-4096) || undefined };
  if (!parentReport.passed) {
    const error = new Error(`Rocket direct-line compile child failed: ${JSON.stringify(envelope.parent)}`);
    error.envelope = envelope;
    throw error;
  }
  console.log(JSON.stringify(envelope));
  return envelope;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const entry = args[0] === '--gpu-child'
    ? compileDirectLineGPU(parseArgs(args)).then(result => { console.log(JSON.stringify(result)); })
    : run(args);
  entry.catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}