/**
 * Opt-in bounded compile-only A/B for pinned dry Rocket directLighting WGSL.
 *
 * Coordinator invocation (absolute existing Dawn webgpu index.js; no download/install):
 *   node tools/rocket-direct-method3-compile-ab.mjs --admit-compile-ab <ABS_WEBGPU_INDEX_JS> [--deadline-ms 300000]
 *
 * Parent owns process/deadline (SIGKILL). Child compiles generic then candidate.
 * Module vs pipeline timings are distinct. Not cold-cache, encode, dispatch,
 * image, FPS, live browser, production mutation, or repo-local artifacts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import {
  ENTRY_POINT,
  METHOD3_VARIANT,
  PASS_ID,
  assembleOrdinaryDryRocketDirectLocal,
  buildRocketDirectMethod3SourceWitness,
} from './rocket-direct-method3-source-witness.mjs';
import { dawnCreateOptions, requiredLimits } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SELF = fileURLToPath(import.meta.url);

export const SCOPE =
  'compile-only Direct Lighting A/B; not cold-cache, encode, dispatch, image, FPS, browser, or production defaults';
export const BACKEND = 'd3d12';
export const DEFAULT_DEADLINE_MS = 300_000;
export const MAX_DEADLINE_MS = 480_000;
export const PINNED_GENERIC_SHA256 =
  '6cdc2ae7b4db8b482295ed0328c0cf2e89fe367b406f3e7239a00d0c1d1f5d4e';
export const PINNED_CANDIDATE_SHA256 =
  '53fae2391a12af16cb7ece0d801e2d3497a562f997f327d8e6b914837976788a';
export const OPEN_RUNTIME_GATES = Object.freeze([
  'owned GPU execution / encode / dispatch',
  'cold-cache attribution',
  'Rocket dry Direct image/HDR witnesses',
  'same-RHI ABBAAB median and P95 ≤1.05',
  'browser FPS / ordinary startup',
  'native parity',
]);

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const check = (ok, message) => { if (!ok) throw new Error(message); };

/** Exact production Direct Lighting groups: scene + shade + write continuation. */
export function directLightingBindGroupDescriptors(contracts) {
  check(contracts?.schemaVersion === 1, 'Pro resource contract schemaVersion=1 required');
  check(contracts.passLayouts?.direct === 'shade', 'passLayouts.direct must be shade');
  check(Array.isArray(contracts.sceneLayout) && contracts.sceneLayout.length > 0, 'sceneLayout required');
  check(Array.isArray(contracts.layouts?.shade) && contracts.layouts.shade.length > 0, 'layouts.shade required');
  return Object.freeze([
    Object.freeze({ entries: structuredClone(contracts.sceneLayout) }),
    Object.freeze({ entries: structuredClone(contracts.layouts.shade) }),
    Object.freeze({
      entries: Object.freeze([
        Object.freeze({ binding: 0, visibility: 4, buffer: Object.freeze({ type: 'storage' }) }),
        Object.freeze({
          binding: 1,
          visibility: 4,
          buffer: Object.freeze({ type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 }),
        }),
      ]),
    }),
  ]);
}

export async function loadDirectLightingBindGroups({
  loadTransport = loadRayTransport,
  readPro = (path) => readFileSync(path, 'utf8'),
  proPath = resolve(ROOT, 'rhi/webgpu-pro-pipelines.js'),
} = {}) {
  const { window } = await loadTransport('direct');
  const context = { window, GPUShaderStage: { COMPUTE: 4 } };
  vm.createContext(context);
  vm.runInContext(readPro(proPath), context, { filename: 'rhi/webgpu-pro-pipelines.js' });
  const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
  return Object.freeze({
    contracts,
    bindGroups: directLightingBindGroupDescriptors(contracts),
    passId: PASS_ID,
    entryPoint: ENTRY_POINT,
  });
}

export function assertPinnedSources({ generic, candidate } = {}) {
  check(generic?.sha256 === PINNED_GENERIC_SHA256,
    `generic SHA pin mismatch (got ${generic?.sha256})`);
  check(candidate?.sha256 === PINNED_CANDIDATE_SHA256,
    `candidate SHA pin mismatch (got ${candidate?.sha256})`);
  check(typeof generic.source === 'string' && generic.source.length > 0, 'generic source required');
  check(typeof candidate.source === 'string' && candidate.source.length > 0, 'candidate source required');
  check(sha256(generic.source) === PINNED_GENERIC_SHA256, 'generic source bytes disagree with pin');
  check(sha256(candidate.source) === PINNED_CANDIDATE_SHA256, 'candidate source bytes disagree with pin');
  return Object.freeze({
    generic: Object.freeze({ sha256: generic.sha256, bytes: Buffer.byteLength(generic.source, 'utf8') }),
    candidate: Object.freeze({ sha256: candidate.sha256, bytes: Buffer.byteLength(candidate.source, 'utf8') }),
  });
}

export function assertHardwareAdmission({
  platform = process.platform,
  backend = BACKEND,
  adapterInfo,
} = {}) {
  check(platform === 'win32', 'Windows host required for D3D12 RTX 3060 Ti compile-ab');
  check(backend === 'd3d12', 'D3D12 backend required');
  check(adapterInfo && adapterInfo.isFallbackAdapter === false,
    'Hardware non-fallback adapter required (explicit isFallbackAdapter===false)');
  const text = `${adapterInfo.description ?? ''} ${adapterInfo.device ?? ''}`;
  check(/\bRTX[\s-]*3060[\s-]*Ti\b/i.test(text), 'RTX 3060 Ti hardware required');
  return Object.freeze({
    platform: 'win32',
    backend: 'd3d12',
    adapterInfo: Object.freeze({ ...adapterInfo }),
  });
}

export function assertExistingDawnEntry(modulePath) {
  check(typeof modulePath === 'string' && isAbsolute(modulePath), 'Absolute Dawn webgpu index.js path required');
  check(!modulePath.includes('://') && !/^[\\/]{2}/.test(modulePath) && !/[?#\0]/.test(modulePath),
    'Local filesystem Dawn entry required (no URL/UNC)');
  check(basename(modulePath) === 'index.js', 'Dawn entry basename must be index.js');
  check(existsSync(modulePath) && statSync(modulePath).isFile(), 'Existing Dawn index.js required (no download)');
  return resolve(modulePath);
}

export function parseArgs(argv) {
  const args = [...argv];
  const admitted = args.includes('--admit-compile-ab');
  const filtered = args.filter((a) => a !== '--admit-compile-ab' && a !== '--child');
  let deadlineMs = DEFAULT_DEADLINE_MS;
  const deadlineIdx = filtered.indexOf('--deadline-ms');
  if (deadlineIdx >= 0) {
    const raw = filtered.splice(deadlineIdx, 2)[1];
    deadlineMs = Number(raw);
  }
  check(admitted === true, 'Opt-in requires --admit-compile-ab');
  check(Number.isInteger(deadlineMs) && deadlineMs > 0 && deadlineMs <= MAX_DEADLINE_MS,
    `deadline-ms must be integer in (0, ${MAX_DEADLINE_MS}]`);
  check(filtered.length === 1, 'Usage: --admit-compile-ab ABSOLUTE_WEBGPU_INDEX_JS [--deadline-ms N]');
  const dawnEntry = assertExistingDawnEntry(filtered[0]);
  return Object.freeze({ admitted: true, dawnEntry, backend: BACKEND, deadlineMs, child: args.includes('--child') });
}

function adapterSnapshot(adapter) {
  const info = {};
  for (const key of ['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter',
    'subgroupMinSize', 'subgroupMaxSize']) {
    if (adapter.info?.[key] !== undefined) info[key] = adapter.info[key];
  }
  return info;
}

export async function compileDirectLightingVariant(device, {
  code,
  entryPoint = ENTRY_POINT,
  bindGroups,
  label,
} = {}) {
  check(typeof code === 'string' && code.length > 0, 'WGSL code required');
  check(typeof entryPoint === 'string' && entryPoint.length > 0, 'entryPoint required');
  check(Array.isArray(bindGroups) && bindGroups.length === 3, 'Exact Direct Lighting bindGroups[3] required');
  const timings = {};
  const timed = async (name, fn) => {
    const t0 = performance.now();
    try { return await fn(); }
    finally { timings[name] = performance.now() - t0; }
  };
  const errors = [];
  const diagnostics = [];
  device.pushErrorScope('validation');
  try {
    const layouts = bindGroups.map((group, i) => device.createBindGroupLayout({
      label: `${label}-bgl-${i}`,
      entries: group.entries,
    }));
    const layout = device.createPipelineLayout({
      label: `${label}-pll`,
      bindGroupLayouts: layouts,
    });
    const module = await timed('shaderModuleMs', () => device.createShaderModule({
      label: `${label}-module`,
      code,
    }));
    const info = await timed('compilationInfoMs', () => module.getCompilationInfo());
    diagnostics.push(...info.messages.map((m) => ({
      type: m.type, message: m.message, lineNum: m.lineNum, linePos: m.linePos,
    })));
    if (!diagnostics.some((m) => m.type === 'error')) {
      await timed('pipelineMs', () => device.createComputePipelineAsync({
        label: `${label}-pipeline`,
        layout,
        compute: { module, entryPoint },
      }));
    }
  } catch (error) {
    errors.push(String(error?.stack ?? error));
  } finally {
    const validation = await device.popErrorScope();
    if (validation) errors.push(`Validation: ${validation.message}`);
  }
  check(!('encode' in timings) && !('dispatch' in timings), 'encode/dispatch timing must not exist');
  return Object.freeze({
    ok: errors.length === 0 && !diagnostics.some((m) => m.type === 'error'),
    label,
    entryPoint,
    timings: Object.freeze({ ...timings }),
    diagnostics: Object.freeze(diagnostics),
    errors: Object.freeze(errors),
    compileOnly: true,
    encode: false,
    dispatch: false,
  });
}

/** Resolve pinned sources; refuse hash mismatch. */
export async function resolvePinnedDirectSources({
  buildWitness = buildRocketDirectMethod3SourceWitness,
  assembleGeneric = assembleOrdinaryDryRocketDirectLocal,
} = {}) {
  const [report, assembled] = await Promise.all([
    buildWitness({ method: 3, variant: METHOD3_VARIANT, admitted: true }),
    assembleGeneric(),
  ]);
  check(report.status === 'specialized',
    `Pinned witness must specialize (got ${report.status}: ${report.reason})`);
  check(report.generic.sha256 === sha256(assembled.source),
    'Witness generic SHA drifted from reassembled Direct LOCAL source');
  const pins = assertPinnedSources({
    generic: { sha256: report.generic.sha256, source: assembled.source },
    candidate: {
      sha256: report.candidate.sha256,
      source: report.candidate.specializedSource,
    },
  });
  return Object.freeze({
    pins,
    genericSource: assembled.source,
    candidateSource: report.candidate.specializedSource,
    activeProfiles: report.activeProfiles,
  });
}

export async function runCompileAbChild({
  dawnEntry,
  platform = process.platform,
  importModule = (url) => import(url),
  createOptions = dawnCreateOptions,
  loadBindGroups = loadDirectLightingBindGroups,
  resolveSources = resolvePinnedDirectSources,
  withRuntime = withDawnRuntime,
} = {}) {
  const path = assertExistingDawnEntry(dawnEntry);
  const [{ bindGroups, contracts }, sources] = await Promise.all([
    loadBindGroups(),
    resolveSources(),
  ]);
  check(contracts.passLayouts.direct === 'shade', 'Direct Lighting contract drift');

  const api = await importModule(pathToFileURL(path).href);
  Object.assign(globalThis, api.globals);
  return withRuntime(api.create(createOptions(BACKEND)), async (gpu) => {
    const adapter = await gpu.requestAdapter({
      forceFallbackAdapter: false,
      powerPreference: 'high-performance',
    });
    check(adapter, 'Adapter required');
    const hardware = assertHardwareAdmission({
      platform,
      backend: BACKEND,
      adapterInfo: adapterSnapshot(adapter),
    });
    const device = await adapter.requestDevice({
      requiredLimits: requiredLimits({ bindGroups }, adapter.limits),
    });
    const uncaptured = [];
    let destroyRequested = false;
    const onError = (event) => uncaptured.push(`Uncaptured: ${event.error?.message ?? event.error}`);
    device.addEventListener('uncapturederror', onError);
    const lost = device.lost.then((info) => info, (error) => {
      uncaptured.push(`Device lost promise: ${error}`);
      return null;
    });

    let generic;
    let candidate;
    try {
      // Sequential same-device A/B: second may see warm driver state — not cold-cache.
      generic = await compileDirectLightingVariant(device, {
        code: sources.genericSource,
        entryPoint: ENTRY_POINT,
        bindGroups,
        label: 'generic-directLighting',
      });
      candidate = await compileDirectLightingVariant(device, {
        code: sources.candidateSource,
        entryPoint: ENTRY_POINT,
        bindGroups,
        label: 'candidate-method3-directLighting',
      });
    } finally {
      destroyRequested = true;
      device.destroy();
      const info = await lost;
      if (info && !(destroyRequested && info.reason === 'destroyed')) {
        uncaptured.push(`Device lost: ${info.reason}: ${info.message}`);
      }
      device.removeEventListener('uncapturederror', onError);
    }

    const ok = generic.ok && candidate.ok && uncaptured.length === 0;
    return Object.freeze({
      scope: SCOPE,
      ok,
      compileOnly: true,
      claimColdCache: false,
      encode: false,
      dispatch: false,
      image: false,
      fps: null,
      artifactsWritten: false,
      liveBrowser: false,
      productionFilesMutated: false,
      passId: PASS_ID,
      entryPoint: ENTRY_POINT,
      backend: BACKEND,
      hardware,
      pins: sources.pins,
      bindGroupCount: bindGroups.length,
      layoutKeys: Object.freeze(['scene', 'shade', 'transport-write']),
      variants: Object.freeze({ generic, candidate }),
      uncaptured: Object.freeze(uncaptured),
      openRuntimeGates: OPEN_RUNTIME_GATES,
      note: 'Sequential generic→candidate module/pipeline API walls only; driver cache uncontrolled; not cold-cache proof',
    });
  });
}

/** Coordinator-owned parent watchdog; bounds hung Dawn/native compiles. */
export function runWithWatchdog(args, {
  spawnProcess = spawn,
  deadlineMs = DEFAULT_DEADLINE_MS,
  execPath = process.execPath,
  scriptPath = SELF,
} = {}) {
  check(Number.isInteger(deadlineMs) && deadlineMs > 0 && deadlineMs <= MAX_DEADLINE_MS,
    `deadline-ms must be integer in (0, ${MAX_DEADLINE_MS}]`);
  return new Promise((resolvePromise, reject) => {
    const child = spawnProcess(execPath, [scriptPath, '--child', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolvePromise(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); }
      finally { finish(new Error(`compile-ab parent watchdog exceeded ${deadlineMs}ms`)); }
    }, deadlineMs);
    child.stdout.on('data', (b) => { stdout = (stdout + String(b)).slice(-1_048_576); });
    child.stderr.on('data', (b) => { stderr = (stderr + String(b)).slice(-1_048_576); });
    child.once('error', (e) => finish(e));
    child.once('close', (code, signal) => {
      if (timedOut) {
        finish(new Error(`compile-ab parent watchdog exceeded ${deadlineMs}ms`));
        return;
      }
      if (code !== 0) {
        finish(new Error(`compile-ab child failed code=${code} signal=${signal}\n${stderr}\n${stdout}`));
        return;
      }
      try {
        const report = JSON.parse(stdout.trim().split('\n').at(-1));
        finish(null, report);
      } catch (error) {
        finish(new Error(`compile-ab child JSON parse failed\n${stderr}\n${stdout}\n${error}`));
      }
    });
  });
}

export async function main(argv, deps = {}) {
  const options = parseArgs(argv);
  if (options.child) {
    return runCompileAbChild({
      dawnEntry: options.dawnEntry,
      platform: deps.platform,
      importModule: deps.importModule,
      createOptions: deps.createOptions,
      loadBindGroups: deps.loadBindGroups,
      resolveSources: deps.resolveSources,
      withRuntime: deps.withRuntime,
    });
  }
  return runWithWatchdog(
    ['--admit-compile-ab', options.dawnEntry, '--deadline-ms', String(options.deadlineMs)],
    {
      spawnProcess: deps.spawnProcess,
      deadlineMs: options.deadlineMs,
      execPath: deps.execPath,
      scriptPath: deps.scriptPath,
    },
  );
}

const executedAsCli = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (executedAsCli) {
  main(process.argv.slice(2)).then((report) => {
    console.log(JSON.stringify(report));
    if (report?.ok === false) process.exitCode = 1;
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
