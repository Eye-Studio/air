import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {join,isAbsolute,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {loadGlobalRelief} from '../engine/terrain/planet-relief-stream.mjs';
import {createPointHeightField} from '../engine/terrain/point-height-field.mjs';
import {createPointRelief,composePointReliefCamera} from '../engine/terrain/point-relief.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';

export const HARNESS_REVISION = 'rocket-glo30-atmosphere-pair-ab-v3-dawn-safe-step';
export const DIAGNOSTIC_MODE = 'diagnostic';
export const DIAGNOSTIC_LIMITER_MODE = 'diagnostic-limiter';
export const SAFE_STEP_MODE = 'safe-step';
export const SCOPE = 'Exact shared atmosphereMain on verified Copernicus 2879/2880 pair vs same-position single-point-v3 actor tile + ETOPO parent; tiny deterministic controls; alternating pair/single timestamps on one D3D12 device. Optional Dawn trace-count diagnostic copies canonical intersectGlobalReliefDistance instrumentation (native/tools/assemble-shaders.mjs AIR_QA_ATMOSPHERE_TRACE_COUNTS) into separate pipelines; optional limiter-counter diagnostic instruments the same intersect loop only (trace.z/rdLen vs abs(f)/rate*factor partition, retry branch) on untimed pipelines writing fxColor. Optional safe-step mode ablates only GLOBAL_RELIEF_OVERRELAX on schema4 pair baseline vs 1.0 with same packet/frame/bindings, untimed counter passes, and exact active RGB16f equality. Not browser FPS, HDR gate, or native parity.';
/** Single shared relaxation constant in assembled global-relief trace (fail closed on drift). */
export const GLOBAL_RELIEF_OVERRELAX_BASELINE = 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;';
export const GLOBAL_RELIEF_OVERRELAX_SAFE_STEP = 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.0;';
export const SAFE_STEP_ARMS = Object.freeze(['baseline', 'safe-step']);
/** Distinct near-horizon sun for safe-step-only RGB gate (does not alter FRAME_CONTROLS). */
export const SAFE_STEP_HORIZON_CONTROL_ID = 'horizon-sun-resolved';
export const SAFE_STEP_NEAR_HORIZON_SUN_DIR = Object.freeze({ x: 0.98, y: 0.05, z: -0.18 });

/** Matches assemble-shaders.mjs AIR_QA_ATMOSPHERE_TRACE_COUNTS anchors (fail closed on drift). */
export const TRACE_COUNT_COLOR_STORE = '  textureStore(fxColor, pixel, vec4f(color, 1.0));';
export const TRACE_COUNT_DIAGNOSTIC_STORE =
  '  textureStore(fxColor, pixel, vec4f(f32(qaTraceQueries), f32(qaTraceSteps), f32(qaTraceInside), f32(qaTraceCaps)));';
export const TRACE_COUNT_LOOP = '  for (var i = 0; i < stepLimit; i = i + 1) {';
export const TRACE_COUNT_TRACE_MISS_RETURN = '  return miss;';
export const TRACE_COUNT_TRACE_MISS_LET = '  let miss = -1.0;';
export const TRACE_COUNT_PRIVATE_VARS = `var<private> qaTraceQueries: u32;
var<private> qaTraceSteps: u32;
var<private> qaTraceInside: u32;
var<private> qaTraceCaps: u32;
`;
/** Step limiter partition anchors in intersectGlobalReliefDistance (fail closed on drift). */
export const LIMITER_STEP_T = '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);';
export const LIMITER_STEP_T_INSTRUMENTED = `    let qaLimitZ = trace.z / rdLen;
    let qaLimitRate = abs(f) / rate * factor;
    let stepT = min(qaLimitRate, qaLimitZ);
    qaLimiterZSteps += select(0u, 1u, qaLimitZ <= qaLimitRate);
    qaLimiterRateSteps += select(0u, 1u, qaLimitRate < qaLimitZ);`;
export const LIMITER_RETRY_CONTINUE = `      retryConservative = true;
      continue;`;
export const LIMITER_RETRY_INSTRUMENTED = `      qaLimiterRetries += 1u;
      retryConservative = true;
      continue;`;
export const LIMITER_DIAGNOSTIC_STORE =
  '  textureStore(fxColor, pixel, vec4f(f32(qaLimiterQueries), f32(qaLimiterZSteps), f32(qaLimiterRateSteps), f32(qaLimiterRetries)));';
export const LIMITER_PRIVATE_VARS = `var<private> qaLimiterQueries: u32;
var<private> qaLimiterZSteps: u32;
var<private> qaLimiterRateSteps: u32;
var<private> qaLimiterRetries: u32;
`;
const TRACE_STEP_LIMIT_MAX = 2048;
const LIMITER_HALF_EXACT_MAX = 2048;

const R = 6371000, RAD = Math.PI / 180;
const WEST_X = 2879, EAST_X = 2880, REGION_Y = 1072;
const PAD_LAT = 22.96875, PAD_LON = 0, MOAT_CELLS = 16;
const POISON = 0x7e00;
const W = 64, H = 8, VIEW_W = 24, VIEW_H = 6, EYE_OFFSET = 20;

const ATMOSPHERE_PARAMS = Object.freeze({
  maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false,
  lineLighting: false, globalRelief: true, cloudTransport: false, cooperativeAtmosphere: false,
  primarySkyDeferred: false, pruneStageFunctions: false,
});

export const FRAME_CONTROLS = Object.freeze([
  { id: 'resolved-on', enableAtmosphere: 1, miss: false },
  { id: 'resolved-off', enableAtmosphere: 0, miss: false },
  { id: 'miss-on', enableAtmosphere: 1, miss: true },
  { id: 'miss-off', enableAtmosphere: 0, miss: true },
]);

export const REPLICATE_COUNT = 4;

export function captureArtifactKey(controlId, arm) {
  return `${controlId}__${arm}`;
}

export function cameraRelativeBodyCenter(eyeWorld) {
  return eyeWorld.map(v => Math.fround(-v));
}

export function buildFiniteAtmosphereFrame(overrides = {}) {
  const xyz = { x: 0, y: 0, z: 0 };
  const rgb = { r: 1, g: 1, b: 1 };
  return {
    time: 0, fov: 60, aperture: 0, focusDist: 100, exposure: 1, frameAlpha: 1,
    showCrosshair: 0, enableShadows: 0, shadowMethod: 0, enableReflections: 0,
    enableSmartReflections: 0, reflectionBlurMethod: 0, enableReflectionShadows: 0,
    dofMode: 0, ambientMethod: 0, enableAA: 0, reflectionMaxDist: 0,
    proceduralMipFiltering: 0, enableLensGhosts: 0, enableLensStreak: 0,
    enableSun: 1, sunIntensity: 36, sunDir: { x: 0.1, y: 0.2, z: -0.97 }, sunAngularRadius: 0.00465,
    enableAtmosphere: 1, atmosphereDensity: 1, atmosphereThickness: 100, atmosphereColor: rgb,
    gravityBodyRadius: R, lightColor: rgb, lightIntensity: 1, glowStrength: 0, sphereCount: 0,
    playerLightPos: xyz, playerLightColor: rgb, playerLightIntensity: 0,
    playerLightDir: { x: 0, y: 0, z: 1 }, playerLightSpot: { lampRadius: 0.05 },
    cloudLayer: { enabled: false, bottom: 1800, top: 12000, density: 0 },
    params0: { z: 2 }, ...overrides,
  };
}

export function buildPadView(eyeWorld, basis, cameraHeight) {
  const bodyCenter = cameraRelativeBodyCenter(eyeWorld);
  return {
    resolutionWidth: VIEW_W, resolutionHeight: VIEW_H, eyeOffsetX: EYE_OFFSET,
    bodyCenter: { x: bodyCenter[0], y: bodyCenter[1], z: bodyCenter[2] },
    renderOrigin: { x: eyeWorld[0], y: eyeWorld[1], z: eyeWorld[2] },
    camPos: { x: 0, y: 0, z: 0 }, camYaw: 0, camPitch: 0, camRoll: 0,
    camForward: { x: basis.forward[0], y: basis.forward[1], z: basis.forward[2] },
    camRight: { x: basis.right[0], y: basis.right[1], z: basis.right[2] },
    camUp: { x: basis.up[0], y: basis.up[1], z: basis.up[2] },
    cameraHeight, coverageSampleIndex: 0,
  };
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function padCameraBasis(eyeWorld) {
  const radial = eyeWorld.map(v => v / Math.hypot(...eyeWorld));
  let east = cross3([0, 1, 0], radial);
  if (Math.hypot(...east) < 1e-8) east = [1, 0, 0];
  east = east.map(v => v / Math.hypot(...east));
  const forward = radial.map(v => -v);
  let up = [
    forward[1] * east[2] - forward[2] * east[1],
    forward[2] * east[0] - forward[0] * east[2],
    forward[0] * east[1] - forward[1] * east[0],
  ];
  up = up.map(v => v / Math.hypot(...up));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const axis of [forward, east, up]) assert.ok(Math.abs(Math.hypot(...axis) - 1) < 1e-5);
  for (const [a, b] of [[forward, east], [forward, up], [east, up]]) assert.ok(Math.abs(dot(a, b)) < 1e-4, 'orthonormal pad basis');
  const triple = dot(forward, [
    east[1] * up[2] - east[2] * up[1],
    east[2] * up[0] - east[0] * up[2],
    east[0] * up[1] - east[1] * up[0],
  ]);
  assert.ok(triple > 0.5, 'right-handed pad basis');
  return { forward, right: east, up, radial };
}

function assertFiniteUniform(uniformData) {
  for (let i = 0; i < uniformData.length; i++) {
    assert.ok(Number.isFinite(uniformData[i]), `uniform[${i}] must be finite`);
  }
}

function tilePaths(root, x, y) {
  const base = join(resolve(root), 'regions/16', String(x), String(y));
  return { bin: base + '.bin', json: base + '.json' };
}

export function loadPointTile(root, x, y) {
  const { bin, json } = tilePaths(root, x, y);
  if (!existsSync(bin) || !existsSync(json)) throw Error(`missing tile ${x}/${y}`);
  const meta = JSON.parse(readFileSync(json, 'utf8'));
  const bytes = readFileSync(bin);
  assert.equal(bytes.length, meta.bytes, `bytes ${x}/${y}`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.sha256, `sha ${x}/${y}`);
  const blendCells = Math.min(32, (meta.width - 1) / 2);
  return { meta, bytes, field: createPointHeightField(bytes, meta, { blendCells }) };
}

function ecef(lat, lon, radius) {
  const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD);
  const sl = Math.sin(lon * RAD), cl = Math.cos(lon * RAD);
  return [radius * c * sl, radius * s, radius * c * cl].map(Math.fround);
}

export async function loadPadReliefContext(worktree, assetRoot) {
  assert.ok(assetRoot, 'point relief asset root required');
  const west = loadPointTile(assetRoot, WEST_X, REGION_Y);
  const east = loadPointTile(assetRoot, EAST_X, REGION_Y);
  const globalPath = join(worktree, 'assets/world/terrain/global');
  if (!existsSync(join(globalPath, 'relief-10min.airdem'))) throw Error('Permanent ETOPO overview absent');
  const fetch = async url => new Response(readFileSync(join(worktree, url.replace(/^\//, ''))));
  const parentPayload = await loadGlobalRelief({ radius: R, detail: { lat: PAD_LAT, lon: PAD_LON }, fetch });
  const parent = parentPayload.relief;
  const actor = createPointRelief(parent, east.field, { radius: R });
  const camera = createPointRelief(parent, west.field, { radius: R });
  const pair = composePointReliefCamera(actor, camera, { radius: R, moatCells: MOAT_CELLS });
  const single = createPointRelief(parent, east.field, { radius: R });
  const eyeWorld = ecef(PAD_LAT, PAD_LON, R + 800);
  const frameCtx = { bodyCenter: [0, 0, 0], renderOrigin: eyeWorld };
  return {
    tiles: { west: west.meta, east: east.meta },
    schemas: { pair: pair.gpuPacket(R, frameCtx)[0], single: single.gpuPacket(R, frameCtx)[0] },
    relief: { pair, single, parent },
    pose: { eyeWorld, PAD_LAT, PAD_LON },
  };
}

export function preflightPadContext(context) {
  assert.equal(context.schemas.pair, 4);
  assert.equal(context.schemas.single, 3);
  assert.equal(FRAME_CONTROLS.length, 4);
  assert.equal(new Set(FRAME_CONTROLS.map(c => c.id)).size, 4);
  const resolved = FRAME_CONTROLS.filter(c => !c.miss && c.enableAtmosphere);
  const off = FRAME_CONTROLS.filter(c => !c.enableAtmosphere);
  assert.equal(resolved.length, 1);
  assert.equal(off.length, 2);
  return { controls: FRAME_CONTROLS.length, pairSchema: context.schemas.pair, singleSchema: context.schemas.single,
    westKey: context.tiles.west.key ?? `terrain/16/${WEST_X}/${REGION_Y}`,
    eastKey: context.tiles.east.key ?? `terrain/16/${EAST_X}/${REGION_Y}` };
}

async function bootstrapRoot(globals) {
  const h = await loadRayTransport('direct'), root = h.window;
  const scripts = ['rhi/utils.js', 'engine/character/ray-lod.js', 'engine/terrain/gpu-packet.js',
    'engine/water/gpu-packet.js', 'rhi/webgpu-scene-buffers.js', 'rhi/webgpu-uniforms.js', 'rhi/webgpu-pro-pipelines.js'];
  for (const rel of scripts) vm.runInNewContext(await readFile(new URL('../' + rel, import.meta.url), 'utf8'), { ...globals, window: root, Float32Array });
  return { root, h };
}

export function buildBaselineAtmosphereWgsl(manifest, ray, capability) {
  return manifest.buildRayPassWGSL(ray, 'atmosphere', { ...ATMOSPHERE_PARAMS, reliefSourceCapability: capability });
}

/**
 * Lab-only pair ablation: disable overrelax retries by lowering the sole assembly constant.
 * Does not alter step limit, min(cap,rate), or field math.
 */
export function applyAtmosphereSafeStepOverrelax(code) {
  if (code.includes(GLOBAL_RELIEF_OVERRELAX_SAFE_STEP)) throw Error('Safe-step constant already present');
  if (code.split(GLOBAL_RELIEF_OVERRELAX_BASELINE).length !== 2) {
    throw Error('Atmosphere overrelax anchor changed');
  }
  return code.replace(GLOBAL_RELIEF_OVERRELAX_BASELINE, GLOBAL_RELIEF_OVERRELAX_SAFE_STEP);
}

export function assertOnlyOverrelaxConstantDiff(baseline, candidate) {
  assert.equal(
    baseline.replace(GLOBAL_RELIEF_OVERRELAX_BASELINE, GLOBAL_RELIEF_OVERRELAX_SAFE_STEP),
    candidate,
    'safe-step shader must differ only by GLOBAL_RELIEF_OVERRELAX',
  );
}

export function safeStepDiagnosticCaptureArtifactKey(controlId, arm, kind) {
  return `${captureArtifactKey(controlId, arm)}__${kind}`;
}

/**
 * Mirror of native/tools/assemble-shaders.mjs AIR_QA_ATMOSPHERE_TRACE_COUNTS (queries/steps/inside/caps).
 * Diagnostic pipelines replace the HDR store with counter output; baseline bytes stay untouched.
 */
export function instrumentAtmosphereTraceCounts(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  const trace = functionRange(code, 'intersectGlobalReliefDistance').text;
  const loop = TRACE_COUNT_LOOP;
  const tail = trace.lastIndexOf(TRACE_COUNT_TRACE_MISS_RETURN);
  const store = TRACE_COUNT_COLOR_STORE;
  if (trace.split(loop).length !== 2 || tail < trace.indexOf(loop) || code.split(store).length !== 2) {
    throw Error('Atmosphere trace count anchors changed');
  }
  const traced = (trace.slice(0, tail) + '  qaTraceCaps += 1u;\n' + trace.slice(tail))
    .replace(TRACE_COUNT_TRACE_MISS_LET, '  qaTraceQueries += 1u;\n  let miss = -1.0;')
    .replace(loop, `${loop}\n    qaTraceSteps += 1u;\n    qaTraceInside += select(0u, 1u, f < 0.0);`);
  return TRACE_COUNT_PRIVATE_VARS + code.replace(trace, traced).replace(store, TRACE_COUNT_DIAGNOSTIC_STORE);
}

/**
 * Limiter-only diagnostic: query count plus per-iteration min(step) partition and retry continues.
 * Does not touch globalReliefTraceSample (no duplicate terrain ops).
 */
export function instrumentAtmosphereLimiterCounts(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  const trace = functionRange(code, 'intersectGlobalReliefDistance').text;
  const loop = TRACE_COUNT_LOOP;
  const store = TRACE_COUNT_COLOR_STORE;
  if (trace.split(loop).length !== 2 || trace.split(LIMITER_STEP_T).length !== 2
      || trace.split(LIMITER_RETRY_CONTINUE).length !== 2 || code.split(store).length !== 2) {
    throw Error('Atmosphere limiter count anchors changed');
  }
  const traced = trace
    .replace(TRACE_COUNT_TRACE_MISS_LET, '  qaLimiterQueries += 1u;\n  let miss = -1.0;')
    .replace(LIMITER_STEP_T, LIMITER_STEP_T_INSTRUMENTED)
    .replace(LIMITER_RETRY_CONTINUE, LIMITER_RETRY_INSTRUMENTED);
  return LIMITER_PRIVATE_VARS + code.replace(trace, traced).replace(store, LIMITER_DIAGNOSTIC_STORE);
}

export function stripAtmosphereLimiterCounts(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  if (!code.startsWith(LIMITER_PRIVATE_VARS)) throw Error('Limiter instrumentation header missing');
  let stripped = code.slice(LIMITER_PRIVATE_VARS.length);
  if (stripped.split(LIMITER_DIAGNOSTIC_STORE).length !== 2) throw Error('Limiter diagnostic store missing');
  stripped = stripped.replace(LIMITER_DIAGNOSTIC_STORE, TRACE_COUNT_COLOR_STORE);
  const trace = functionRange(stripped, 'intersectGlobalReliefDistance').text;
  if (trace.split(LIMITER_STEP_T_INSTRUMENTED).length !== 2
      || trace.split(LIMITER_RETRY_INSTRUMENTED).length !== 2) {
    throw Error('Limiter instrumentation body missing');
  }
  const restored = trace
    .replace('  qaLimiterQueries += 1u;\n  let miss = -1.0;', TRACE_COUNT_TRACE_MISS_LET)
    .replace(LIMITER_STEP_T_INSTRUMENTED, LIMITER_STEP_T)
    .replace(LIMITER_RETRY_INSTRUMENTED, LIMITER_RETRY_CONTINUE);
  return stripped.replace(trace, restored);
}

export function validateTraceCountTuple(queries, steps, inside, caps) {
  for (const [name, value] of [['queries', queries], ['steps', steps], ['inside', inside], ['caps', caps]]) {
    assert.ok(Number.isFinite(value), `${name} must be finite`);
    assert.ok(value >= 0 && value === Math.trunc(value), `${name} must be a non-negative integer`);
  }
  assert.ok(steps < TRACE_STEP_LIMIT_MAX, 'steps out of range');
  assert.ok(inside <= steps, 'inside cannot exceed steps');
  assert.ok(caps <= queries, 'caps cannot exceed queries');
}

function assertLimiterHalfExact(name, value) {
  assert.ok(value >= 0 && value <= LIMITER_HALF_EXACT_MAX && value === Math.trunc(value),
    `${name} must be a non-negative integer representable in rgba16float`);
}

export function validateLimiterCountTuple(queries, zSteps, rateSteps, retries) {
  for (const [name, value] of [['queries', queries], ['zSteps', zSteps], ['rateSteps', rateSteps], ['retries', retries]]) {
    assert.ok(Number.isFinite(value), `${name} must be finite`);
    assert.ok(value >= 0 && value === Math.trunc(value), `${name} must be a non-negative integer`);
    assertLimiterHalfExact(name, value);
  }
  const steps = zSteps + rateSteps;
  assert.ok(steps <= queries * TRACE_STEP_LIMIT_MAX, 'limiter step partition out of range');
  assert.ok(retries <= steps, 'retries cannot exceed loop steps');
}

export function validateLimiterAggregate(stats) {
  const { queryTotal, zStepTotal, rateStepTotal, retryTotal } = stats;
  assert.ok(Number.isInteger(queryTotal) && Number.isInteger(zStepTotal)
    && Number.isInteger(rateStepTotal) && Number.isInteger(retryTotal));
  assert.equal(zStepTotal + rateStepTotal, stats.stepPartitionTotal,
    'limiter z/rate partition must sum to loop steps');
  assert.ok(retryTotal <= stats.stepPartitionTotal, 'aggregate retries cannot exceed loop steps');
  if (queryTotal > 0) assert.ok(stats.stepPartitionTotal > 0, 'limiter steps required when queries fire');
}

function isActivePixel(x, y, i) {
  return x >= EYE_OFFSET && x < EYE_OFFSET + VIEW_W && y < VIEW_H && i % 2 === 0;
}

function readCountPixel(raw, i) {
  const channels = [];
  for (let c = 0; c < 4; c++) {
    const half = raw.readUInt16LE(i * 8 + c * 2);
    if (half === POISON) return null;
    channels.push(decodeHalf(half));
  }
  const [queries, steps, inside, caps] = channels;
  validateTraceCountTuple(queries, steps, inside, caps);
  return { queries, steps, inside, caps };
}

function readLimiterCountPixel(raw, i) {
  const channels = [];
  for (let c = 0; c < 4; c++) {
    const half = raw.readUInt16LE(i * 8 + c * 2);
    if (half === POISON) return null;
    const decoded = decodeHalf(half);
    if (!Number.isFinite(decoded) || decoded < 0 || decoded !== Math.trunc(decoded)
        || decoded > LIMITER_HALF_EXACT_MAX) {
      throw Error('limiter half channel overflow or saturation');
    }
    channels.push(decoded);
  }
  const [queries, zSteps, rateSteps, retries] = channels;
  validateLimiterCountTuple(queries, zSteps, rateSteps, retries);
  return { queries, zSteps, rateSteps, retries, stepPartitionTotal: zSteps + rateSteps };
}

export function summarizeDiagnosticReadback(raw, control) {
  let active = 0, touched = 0, poisoned = 0, queryTotal = 0, stepTotal = 0, insideTotal = 0, capTotal = 0;
  let maxQueries = 0, peakSteps = 0, offMissZero = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, on = isActivePixel(x, y, i);
    if (!on) {
      for (let c = 0; c < 4; c++) if (raw.readUInt16LE(i * 8 + c * 2) === POISON) poisoned++;
      continue;
    }
    active++;
    const sample = readCountPixel(raw, i);
    if (!sample) continue;
    const { queries, steps, inside, caps } = sample;
    if (!control.enableAtmosphere) {
      assert.equal(queries, 0, `${control.id} atmosphere-off active pixel must not emit trace counts`);
      assert.equal(steps, 0);
      assert.equal(inside, 0);
      assert.equal(caps, 0);
      offMissZero++;
      continue;
    }
    touched += queries > 0 ? 1 : 0;
    queryTotal += queries;
    stepTotal += steps;
    insideTotal += inside;
    capTotal += caps;
    maxQueries = Math.max(maxQueries, queries);
    peakSteps = Math.max(peakSteps, steps);
  }
  return {
    active, touched, poisoned, queryTotal, stepTotal, insideTotal, capTotal,
    maxQueries, peakSteps, offMissZero,
  };
}

export function diagnosticCaptureArtifactKey(controlId, arm) {
  return `${captureArtifactKey(controlId, arm)}__trace-counts`;
}

export function diagnosticLimiterCaptureArtifactKey(controlId, arm) {
  return `${captureArtifactKey(controlId, arm)}__limiter-counts`;
}

export function summarizeDiagnosticLimiterReadback(raw, control) {
  let active = 0, touched = 0, poisoned = 0, queryTotal = 0, zStepTotal = 0, rateStepTotal = 0, retryTotal = 0;
  let stepPartitionTotal = 0, maxQueries = 0, offMissZero = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, on = isActivePixel(x, y, i);
    if (!on) {
      for (let c = 0; c < 4; c++) if (raw.readUInt16LE(i * 8 + c * 2) === POISON) poisoned++;
      continue;
    }
    active++;
    const sample = readLimiterCountPixel(raw, i);
    if (!sample) continue;
    const { queries, zSteps, rateSteps, retries } = sample;
    if (!control.enableAtmosphere) {
      assert.equal(queries, 0, `${control.id} atmosphere-off active pixel must not emit limiter counts`);
      assert.equal(zSteps, 0);
      assert.equal(rateSteps, 0);
      assert.equal(retries, 0);
      offMissZero++;
      continue;
    }
    touched += queries > 0 ? 1 : 0;
    queryTotal += queries;
    zStepTotal += zSteps;
    rateStepTotal += rateSteps;
    retryTotal += retries;
    stepPartitionTotal += zSteps + rateSteps;
    maxQueries = Math.max(maxQueries, queries);
  }
  const stats = {
    active, touched, poisoned, queryTotal, zStepTotal, rateStepTotal, retryTotal, stepPartitionTotal,
    maxQueries, offMissZero,
  };
  validateLimiterAggregate(stats);
  return stats;
}

function makeSceneBindGroup(device, layout, sceneEntries, sceneOwner, uniform, whiteView, arrayView, sampler) {
  const dummy = device.createBuffer({ size: 1024, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  return device.createBindGroup({ layout, entries: sceneEntries.map(e => {
    const binding = e.binding;
    if (binding === 0) return { binding, resource: { buffer: uniform } };
    if (binding === 18) return { binding, resource: { buffer: sceneOwner.globalReliefBuffer } };
    if (binding === 16) return { binding, resource: { buffer: sceneOwner.terrainBuffer } };
    if (binding === 17) return { binding, resource: { buffer: sceneOwner.waterBuffer } };
    if (e.buffer) return { binding, resource: { buffer: dummy } };
    if (e.sampler) return { binding, resource: sampler };
    if (binding === 5) return { binding, resource: arrayView };
    return { binding, resource: whiteView };
  }) });
}

function writeFrameUniforms(root, device, buffer, view, frame) {
  const uniformData = new Float32Array(124);
  root.EngineWebGPUUniforms.writeWebGPUUniforms({
    device, viewCameraBasis: root.EngineRHIUtils.viewCameraBasis, uniformData, frame, view,
    buffer, terrainTileUniform: [0, 0, 0, 0], stochasticSampleTick: 1,
  });
  assertFiniteUniform(uniformData);
}

function seedTargets(device, contract, textures, control, poisonBuf) {
  const hit = new Float32Array(W * H * 4);
  const staged = new Uint16Array(W * H * 4);
  const baseT = control.miss ? -1 : 458;
  for (let i = 0; i < W * H; i++) {
    const active = i % 2 === 0;
    hit.set([0, 0, 1, active ? baseT : -1], i * 4);
    staged.set([0x3000, 0x3400, 0x3800, 0x3c00], i * 4);
  }
  device.queue.writeTexture({ texture: textures.get(0) }, hit, { bytesPerRow: W * 16 }, [W, H]);
  for (const b of [1, 2, 3]) device.queue.writeTexture({ texture: textures.get(b) }, staged, { bytesPerRow: W * 8 }, [W, H]);
  device.queue.writeTexture({ texture: textures.get(9) }, staged, { bytesPerRow: W * 8 }, [W, H]);
  device.queue.writeTexture({ texture: textures.get(5) }, poisonBuf, { bytesPerRow: W * 8 }, [W, H]);
}

function countActiveRgbHalfDrift(ref, cand) {
  let driftChannels = 0, maxHalfDelta = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, on = isActivePixel(x, y, i);
    if (!on) continue;
    for (let c = 0; c < 3; c++) {
      const a = decodeHalf(ref.readUInt16LE(i * 8 + c * 2)), b = decodeHalf(cand.readUInt16LE(i * 8 + c * 2));
      if (a !== b) driftChannels++;
      maxHalfDelta = Math.max(maxHalfDelta, Math.abs(a - b));
    }
  }
  return { driftChannels, maxHalfDelta };
}

function summarizeReadback(raw, control) {
  let active = 0, changed = 0, poisoned = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, on = isActivePixel(x, y, i);
    if (!on) {
      for (let c = 0; c < 4; c++) if (raw.readUInt16LE(i * 8 + c * 2) === POISON) poisoned++;
      continue;
    }
    active++;
    const wrote = !raw.subarray(i * 8, i * 8 + 6).equals(Buffer.alloc(6, 0)) && raw.readUInt16LE(i * 8) !== POISON;
    if (control.enableAtmosphere && !control.miss && wrote) changed++;
    if (control.enableAtmosphere) {
      for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(decodeHalf(raw.readUInt16LE(i * 8 + c * 2))));
    }
  }
  return { active, changed, poisoned };
}

export async function run(argv) {
  const [dawn, output, mode] = argv;
  if (!dawn || !output || !isAbsolute(dawn) || !isAbsolute(output)) throw Error('Absolute Dawn module and output required');
  const diagnosticCounts = mode === DIAGNOSTIC_MODE;
  const diagnosticLimiter = mode === DIAGNOSTIC_LIMITER_MODE;
  const safeStep = mode === SAFE_STEP_MODE;
  if (mode !== undefined && mode !== DIAGNOSTIC_MODE && mode !== DIAGNOSTIC_LIMITER_MODE && !safeStep) {
    throw Error(`Unknown mode ${mode}; use ${DIAGNOSTIC_MODE}, ${DIAGNOSTIC_LIMITER_MODE}, or ${SAFE_STEP_MODE}`);
  }
  const worktree = fileURLToPath(new URL('..', import.meta.url));
  const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;
  if (!assetRoot) throw Error('Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root');
  const context = await loadPadReliefContext(worktree, assetRoot);
  const preflight = preflightPadContext(context);
  await mkdir(output);
  const pins = {}, save = async (name, b) => {
    b = typeof b === 'string' ? Buffer.from(b) : Buffer.from(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength ?? b.length);
    await writeFile(join(output, name), b, { flag: 'wx' });
    pins[name] = { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') };
  };
  const api = await import(pathToFileURL(dawn));
  Object.assign(globalThis, api.globals);
  const { root, h } = await bootstrapRoot(api.globals);
  const pairCode = buildBaselineAtmosphereWgsl(h.manifest, h.ray, 'point-pair-v3-v4');
  const singleCode = buildBaselineAtmosphereWgsl(h.manifest, h.ray, 'single-point-v3');
  const pairBaselineSha = createHash('sha256').update(pairCode).digest('hex');
  const singleBaselineSha = createHash('sha256').update(singleCode).digest('hex');
  await save('pair-atmosphere.wgsl', pairCode);
  await save('single-atmosphere.wgsl', singleCode);
  await save('preflight.json', JSON.stringify({ harnessRevision: HARNESS_REVISION, preflight, scope: SCOPE }, null, 2));
  for (const name of ['tools/rocket-pair-atmosphere-ab.mjs', 'tools/dawn-runtime-owner.mjs', 'tools/helpers/half-float.mjs']) {
    await save('source-' + name.replaceAll('/', '__'), await readFile(new URL('../' + name, import.meta.url)));
  }
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    if (!adapter.features.has('timestamp-query')) throw Error('timestamp-query required');
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'],
      requiredLimits: { maxStorageTexturesPerShaderStage: 6 } });
    const owned = [], errors = [];
    let scoped = false, failure, result;
    const own = x => (owned.push(x), x);
    const onError = e => errors.push(String(e.error.message));
    device.addEventListener('uncapturederror', onError);
    let closing = false;
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    try {
      device.pushErrorScope('validation');
      scoped = true;
      const compileStarted = performance.now();
      const contract = root.EngineWebGPUProPipelines.getProResourceContracts();
      const sceneEntries = contract.sceneLayout;
      const sceneLayout = device.createBindGroupLayout({ entries: sceneEntries });
      const targetLayout = device.createBindGroupLayout({ entries: contract.layouts.atmosphere });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, targetLayout] });
      async function compile(code, label) {
        const module = device.createShaderModule({ code, label });
        const info = await module.getCompilationInfo();
        const compileErrors = info.messages.filter(m => m.type === 'error');
        if (compileErrors.length) throw Error(compileErrors.map(m => m.message).join('\n'));
        return device.createComputePipelineAsync({ layout, compute: { module, entryPoint: 'atmosphereMain' } });
      }
      const pairPipeline = await compile(pairCode, 'pair-atmosphere');
      const singlePipeline = safeStep ? null : await compile(singleCode, 'single-atmosphere');
      let pairSafeStepCode = null, pairSafeStepPipeline = null;
      if (safeStep) {
        pairSafeStepCode = applyAtmosphereSafeStepOverrelax(pairCode);
        assertOnlyOverrelaxConstantDiff(pairCode, pairSafeStepCode);
        assert.equal(createHash('sha256').update(pairCode).digest('hex'), pairBaselineSha);
        await save('pair-atmosphere-safe-step.wgsl', pairSafeStepCode);
        pairSafeStepPipeline = await compile(pairSafeStepCode, 'pair-atmosphere-safe-step');
      }
      const range = root.EngineWgslModuleSelector.functionRange;
      let pairDiagPipeline = null, singleDiagPipeline = null;
      let pairLimiterPipeline = null, singleLimiterPipeline = null;
      if (diagnosticCounts) {
        const pairDiagCode = instrumentAtmosphereTraceCounts(pairCode, range);
        const singleDiagCode = instrumentAtmosphereTraceCounts(singleCode, range);
        assert.notEqual(pairDiagCode, pairCode);
        assert.notEqual(singleDiagCode, singleCode);
        assert.equal(createHash('sha256').update(pairCode).digest('hex'), pairBaselineSha);
        assert.equal(createHash('sha256').update(singleCode).digest('hex'), singleBaselineSha);
        await save('pair-atmosphere-trace-counts.wgsl', pairDiagCode);
        await save('single-atmosphere-trace-counts.wgsl', singleDiagCode);
        pairDiagPipeline = await compile(pairDiagCode, 'pair-atmosphere-trace-counts');
        singleDiagPipeline = await compile(singleDiagCode, 'single-atmosphere-trace-counts');
      }
      if (diagnosticLimiter) {
        const pairLimiterCode = instrumentAtmosphereLimiterCounts(pairCode, range);
        const singleLimiterCode = instrumentAtmosphereLimiterCounts(singleCode, range);
        assert.notEqual(pairLimiterCode, pairCode);
        assert.notEqual(singleLimiterCode, singleCode);
        assert.equal(stripAtmosphereLimiterCounts(pairLimiterCode, range), pairCode);
        assert.equal(stripAtmosphereLimiterCounts(singleLimiterCode, range), singleCode);
        assert.equal(createHash('sha256').update(pairCode).digest('hex'), pairBaselineSha);
        assert.equal(createHash('sha256').update(singleCode).digest('hex'), singleBaselineSha);
        await save('pair-atmosphere-limiter-counts.wgsl', pairLimiterCode);
        await save('single-atmosphere-limiter-counts.wgsl', singleLimiterCode);
        pairLimiterPipeline = await compile(pairLimiterCode, 'pair-atmosphere-limiter-counts');
        singleLimiterPipeline = await compile(singleLimiterCode, 'single-atmosphere-limiter-counts');
      }
      let safeStepTracePipelines = null, safeStepLimiterPipelines = null;
      if (safeStep) {
        const baselineTraceCode = instrumentAtmosphereTraceCounts(pairCode, range);
        const candidateTraceCode = instrumentAtmosphereTraceCounts(pairSafeStepCode, range);
        const baselineLimiterCode = instrumentAtmosphereLimiterCounts(pairCode, range);
        const candidateLimiterCode = instrumentAtmosphereLimiterCounts(pairSafeStepCode, range);
        assert.equal(stripAtmosphereLimiterCounts(baselineLimiterCode, range), pairCode);
        assert.equal(stripAtmosphereLimiterCounts(candidateLimiterCode, range), pairSafeStepCode);
        await save('pair-atmosphere-safe-step-trace-counts.wgsl', candidateTraceCode);
        await save('pair-atmosphere-safe-step-limiter-counts.wgsl', candidateLimiterCode);
        safeStepTracePipelines = {
          baseline: await compile(baselineTraceCode, 'pair-baseline-trace-counts'),
          'safe-step': await compile(candidateTraceCode, 'pair-safe-step-trace-counts'),
        };
        safeStepLimiterPipelines = {
          baseline: await compile(baselineLimiterCode, 'pair-baseline-limiter-counts'),
          'safe-step': await compile(candidateLimiterCode, 'pair-safe-step-limiter-counts'),
        };
      }
      const compileMs = performance.now() - compileStarted;
      const white = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
      const terrainArray = own(device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: terrainArray }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1, 1]);
      const sampler = device.createSampler();
      const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const textures = new Map(contract.layouts.atmosphere.map(e => [e.binding, own(device.createTexture({ size: [W, H], format: e.storageTexture.format, usage }))]));
      const targets = device.createBindGroup({ layout: targetLayout, entries: [...textures].map(([binding, t]) => ({ binding, resource: t.createView() })) });
      const sceneOwner = root.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 32, globalRelief: true });
      owned.push({ destroy: () => sceneOwner.dispose() });
      const uniform = own(device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const sceneGroupStatic = makeSceneBindGroup(device, sceneLayout, sceneEntries, sceneOwner, uniform,
        white.createView(), terrainArray.createView({ dimension: '2d-array' }), sampler);
      const poison = new Uint16Array(W * H * 4).fill(POISON);
      const eye = context.pose.eyeWorld;
      const reliefFrame = { bodyCenter: [0, 0, 0], renderOrigin: eye };
      const cameraHeight = Math.fround(Math.hypot(...eye) - R);
      assert.ok(Number.isFinite(cameraHeight) && cameraHeight > 0);
      const basis = padCameraBasis(eye);
      const view = buildPadView(eye, basis, cameraHeight);
      const frame = buildFiniteAtmosphereFrame();
      const query = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const resolve = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }));
      const timingArms = safeStep ? SAFE_STEP_ARMS : ['pair', 'single'];
      const timingsByControl = Object.fromEntries(FRAME_CONTROLS.map(c => [
        c.id, Object.fromEntries(timingArms.map(arm => [arm, []])),
      ]));
      const captures = {};
      const traceCountStats = (diagnosticCounts || safeStep)
        ? Object.fromEntries(FRAME_CONTROLS.map(c => [
          c.id, Object.fromEntries((safeStep ? SAFE_STEP_ARMS : ['pair', 'single']).map(arm => [arm, null])),
        ])) : null;
      const limiterCountStats = (diagnosticLimiter || safeStep)
        ? Object.fromEntries(FRAME_CONTROLS.map(c => [
          c.id, Object.fromEntries((safeStep ? SAFE_STEP_ARMS : ['pair', 'single']).map(arm => [arm, null])),
        ])) : null;
      for (const control of FRAME_CONTROLS) {
        frame.enableAtmosphere = control.enableAtmosphere;
        writeFrameUniforms(root, device, uniform, view, frame);
        seedTargets(device, contract, textures, control, poison);
        for (let replicate = 0; replicate < REPLICATE_COUNT; replicate++) {
          const arms = safeStep
            ? (replicate % 2 === 0 ? [...SAFE_STEP_ARMS] : [...SAFE_STEP_ARMS].reverse())
            : (replicate % 2 === 0 ? ['pair', 'single'] : ['single', 'pair']);
          for (const arm of arms) {
            const relief = safeStep ? context.relief.pair
              : (arm === 'pair' ? context.relief.pair : context.relief.single);
            sceneOwner.uploadGlobalRelief(relief.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(relief.pointFrames(reliefFrame));
            const pipeline = safeStep
              ? (arm === 'baseline' ? pairPipeline : pairSafeStepPipeline)
              : (arm === 'pair' ? pairPipeline : singlePipeline);
            const real = device.createCommandEncoder();
            const encoder = new Proxy(real, { get(target, key) {
              if (key === 'beginComputePass') {
                return desc => target.beginComputePass({ ...desc, timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
              }
              const v = Reflect.get(target, key, target);
              return typeof v === 'function' ? v.bind(target) : v;
            } });
            const pass = encoder.beginComputePass({ label: `${control.id}/${arm}/r${replicate}` });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, sceneGroupStatic);
            pass.setBindGroup(1, targets);
            pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
            pass.end();
            real.resolveQuerySet(query, 0, 2, resolve, 0);
            const timing = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
            real.copyBufferToBuffer(resolve, 0, timing, 0, 16);
            const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
            real.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
            device.queue.submit([real.finish()]);
            await timing.mapAsync(GPUMapMode.READ);
            const tbuf = Buffer.from(timing.getMappedRange().slice(0));
            timing.unmap();
            const ms = Number(tbuf.readBigUInt64LE(8) - tbuf.readBigUInt64LE(0)) / 1e6;
            assert.ok(Number.isFinite(ms) && ms >= 0);
            timingsByControl[control.id][arm].push(ms);
            await read.mapAsync(GPUMapMode.READ);
            const raw = Buffer.from(read.getMappedRange().slice(0));
            read.unmap();
            const stats = summarizeReadback(raw, control);
            assert.ok(stats.active > 0, `${control.id}/${arm} active pixels`);
            if (replicate === REPLICATE_COUNT - 1) {
              const key = captureArtifactKey(control.id, arm);
              captures[key] = raw;
              await save(key + '.bin', raw);
              await save(key + '-stats.json', JSON.stringify(stats));
            }
          }
        }
      }
      if (safeStep) {
        const horizonControl = FRAME_CONTROLS.find(c => c.id === 'resolved-on');
        assert.ok(horizonControl);
        frame.enableAtmosphere = horizonControl.enableAtmosphere;
        frame.sunDir = { ...SAFE_STEP_NEAR_HORIZON_SUN_DIR };
        writeFrameUniforms(root, device, uniform, view, frame);
        seedTargets(device, contract, textures, horizonControl, poison);
        for (const arm of SAFE_STEP_ARMS) {
          sceneOwner.uploadGlobalRelief(context.relief.pair.gpuPacket(R, reliefFrame));
          sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));
          const pipeline = arm === 'baseline' ? pairPipeline : pairSafeStepPipeline;
          const encoder = device.createCommandEncoder({ label: `${SAFE_STEP_HORIZON_CONTROL_ID}/${arm}` });
          const pass = encoder.beginComputePass({ label: `horizon/${arm}` });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, sceneGroupStatic);
          pass.setBindGroup(1, targets);
          pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
          pass.end();
          const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
          device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);
          const raw = Buffer.from(read.getMappedRange().slice(0));
          read.unmap();
          const key = captureArtifactKey(SAFE_STEP_HORIZON_CONTROL_ID, arm);
          captures[key] = raw;
          await save(key + '.bin', raw);
        }
        frame.sunDir = buildFiniteAtmosphereFrame().sunDir;
      }
      if (diagnosticCounts) {
        for (const control of FRAME_CONTROLS) {
          frame.enableAtmosphere = control.enableAtmosphere;
          writeFrameUniforms(root, device, uniform, view, frame);
          seedTargets(device, contract, textures, control, poison);
          for (const arm of ['pair', 'single']) {
            const relief = arm === 'pair' ? context.relief.pair : context.relief.single;
            sceneOwner.uploadGlobalRelief(relief.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(relief.pointFrames(reliefFrame));
            const pipeline = arm === 'pair' ? pairDiagPipeline : singleDiagPipeline;
            const encoder = device.createCommandEncoder({ label: `diag/${control.id}/${arm}` });
            const pass = encoder.beginComputePass({ label: `trace-counts/${control.id}/${arm}` });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, sceneGroupStatic);
            pass.setBindGroup(1, targets);
            pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
            pass.end();
            const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
            encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
            device.queue.submit([encoder.finish()]);
            await read.mapAsync(GPUMapMode.READ);
            const raw = Buffer.from(read.getMappedRange().slice(0));
            read.unmap();
            const stats = summarizeDiagnosticReadback(raw, control);
            const key = diagnosticCaptureArtifactKey(control.id, arm);
            traceCountStats[control.id][arm] = stats;
            await save(key + '.bin', raw);
            await save(key + '-stats.json', JSON.stringify(stats));
          }
        }
        const resolvedOnPair = traceCountStats['resolved-on'].pair;
        const resolvedOnSingle = traceCountStats['resolved-on'].single;
        assert.ok(resolvedOnPair?.queryTotal > 0 && resolvedOnPair.stepTotal > 0, 'pair trace-count telemetry missing');
        assert.ok(resolvedOnSingle?.queryTotal > 0 && resolvedOnSingle.stepTotal > 0, 'single trace-count telemetry missing');
        assert.equal(traceCountStats['resolved-off'].pair.queryTotal, 0);
        assert.equal(traceCountStats['resolved-off'].single.queryTotal, 0);
        for (const id of ['resolved-off', 'miss-off']) {
          const stats = traceCountStats[id].pair;
          assert.equal(stats.offMissZero, stats.active, `${id} active pixels must stay at zero trace counts`);
        }
      }
      if (diagnosticLimiter) {
        for (const control of FRAME_CONTROLS) {
          frame.enableAtmosphere = control.enableAtmosphere;
          writeFrameUniforms(root, device, uniform, view, frame);
          seedTargets(device, contract, textures, control, poison);
          for (const arm of ['pair', 'single']) {
            const relief = arm === 'pair' ? context.relief.pair : context.relief.single;
            sceneOwner.uploadGlobalRelief(relief.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(relief.pointFrames(reliefFrame));
            const pipeline = arm === 'pair' ? pairLimiterPipeline : singleLimiterPipeline;
            const encoder = device.createCommandEncoder({ label: `diag-limiter/${control.id}/${arm}` });
            const pass = encoder.beginComputePass({ label: `limiter-counts/${control.id}/${arm}` });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, sceneGroupStatic);
            pass.setBindGroup(1, targets);
            pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
            pass.end();
            const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
            encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
            device.queue.submit([encoder.finish()]);
            await read.mapAsync(GPUMapMode.READ);
            const raw = Buffer.from(read.getMappedRange().slice(0));
            read.unmap();
            const stats = summarizeDiagnosticLimiterReadback(raw, control);
            const key = diagnosticLimiterCaptureArtifactKey(control.id, arm);
            limiterCountStats[control.id][arm] = stats;
            await save(key + '.bin', raw);
            await save(key + '-stats.json', JSON.stringify(stats));
          }
        }
        const resolvedOnPair = limiterCountStats['resolved-on'].pair;
        const resolvedOnSingle = limiterCountStats['resolved-on'].single;
        assert.ok(resolvedOnPair?.queryTotal > 0 && resolvedOnPair.stepPartitionTotal > 0, 'pair limiter telemetry missing');
        assert.ok(resolvedOnSingle?.queryTotal > 0 && resolvedOnSingle.stepPartitionTotal > 0, 'single limiter telemetry missing');
        assert.equal(resolvedOnPair.queryTotal, resolvedOnSingle.queryTotal, 'pair/single must share query total');
        assert.equal(limiterCountStats['resolved-off'].pair.queryTotal, 0);
        assert.equal(limiterCountStats['resolved-off'].single.queryTotal, 0);
        for (const id of ['resolved-off', 'miss-off']) {
          const stats = limiterCountStats[id].pair;
          assert.equal(stats.offMissZero, stats.active, `${id} active pixels must stay at zero limiter counts`);
        }
      }
      if (safeStep && safeStepTracePipelines && safeStepLimiterPipelines) {
        for (const control of FRAME_CONTROLS) {
          frame.enableAtmosphere = control.enableAtmosphere;
          writeFrameUniforms(root, device, uniform, view, frame);
          seedTargets(device, contract, textures, control, poison);
          for (const arm of SAFE_STEP_ARMS) {
            sceneOwner.uploadGlobalRelief(context.relief.pair.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));
            for (const [kind, pipelines, summarize] of [
              ['trace-counts', safeStepTracePipelines, summarizeDiagnosticReadback],
              ['limiter-counts', safeStepLimiterPipelines, summarizeDiagnosticLimiterReadback],
            ]) {
              const encoder = device.createCommandEncoder({ label: `safe-step-diag/${kind}/${control.id}/${arm}` });
              const pass = encoder.beginComputePass({ label: `${kind}/${control.id}/${arm}` });
              pass.setPipeline(pipelines[arm]);
              pass.setBindGroup(0, sceneGroupStatic);
              pass.setBindGroup(1, targets);
              pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
              pass.end();
              const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
              encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
              device.queue.submit([encoder.finish()]);
              await read.mapAsync(GPUMapMode.READ);
              const raw = Buffer.from(read.getMappedRange().slice(0));
              read.unmap();
              const stats = summarize(raw, control);
              const key = safeStepDiagnosticCaptureArtifactKey(control.id, arm, kind);
              if (kind === 'trace-counts') traceCountStats[control.id][arm] = stats;
              else limiterCountStats[control.id][arm] = stats;
              await save(key + '.bin', raw);
              await save(key + '-stats.json', JSON.stringify(stats));
            }
          }
        }
        const baselineLimiter = limiterCountStats['resolved-on'].baseline;
        assert.ok(baselineLimiter?.queryTotal > 0 && baselineLimiter.stepPartitionTotal > 0, 'safe-step baseline limiter telemetry missing');
        const candidateLimiter = limiterCountStats['resolved-on']['safe-step'];
        assert.ok(candidateLimiter?.queryTotal > 0, 'safe-step candidate limiter telemetry missing');
        assert.equal(baselineLimiter.queryTotal, candidateLimiter.queryTotal, 'safe-step arms must share query total');
      }
      const captureArms = safeStep ? SAFE_STEP_ARMS : ['pair', 'single'];
      for (const control of FRAME_CONTROLS) {
        for (const arm of captureArms) {
          assert.ok(captures[captureArtifactKey(control.id, arm)], `missing capture ${control.id}/${arm}`);
        }
      }
      let pairSingleDiff = 0, maxHalfDelta = 0, safeStepRgbDrift = null, horizonSafeStepRgbDrift = null;
      let safeStepRejected = false, safeStepHorizonRejected = false;
      if (safeStep) {
        const baselineRef = captures[captureArtifactKey('resolved-on', 'baseline')];
        const safeRef = captures[captureArtifactKey('resolved-on', 'safe-step')];
        assert.ok(baselineRef && safeRef);
        safeStepRgbDrift = countActiveRgbHalfDrift(baselineRef, safeRef);
        if (safeStepRgbDrift.driftChannels > 0) safeStepRejected = true;
        const horizonBase = captures[captureArtifactKey(SAFE_STEP_HORIZON_CONTROL_ID, 'baseline')];
        const horizonCand = captures[captureArtifactKey(SAFE_STEP_HORIZON_CONTROL_ID, 'safe-step')];
        assert.ok(horizonBase && horizonCand);
        horizonSafeStepRgbDrift = countActiveRgbHalfDrift(horizonBase, horizonCand);
        if (horizonSafeStepRgbDrift.driftChannels > 0) safeStepHorizonRejected = true;
        maxHalfDelta = Math.max(safeStepRgbDrift.maxHalfDelta, horizonSafeStepRgbDrift.maxHalfDelta);
      } else {
        const ref = captures[captureArtifactKey('resolved-on', 'pair')];
        const cand = captures[captureArtifactKey('resolved-on', 'single')];
        assert.ok(ref && cand);
        const drift = countActiveRgbHalfDrift(ref, cand);
        pairSingleDiff = drift.driftChannels;
        maxHalfDelta = drift.maxHalfDelta;
      }
      const primaryArm = safeStep ? 'baseline' : 'pair';
      const off = captures[captureArtifactKey('resolved-off', primaryArm)];
      const on = captures[captureArtifactKey('resolved-on', primaryArm)];
      let enabledChanged = 0;
      for (let i = 0; i < W * H * 8; i += 2) if (off[i] !== on[i] || off[i + 1] !== on[i + 1]) enabledChanged++;
      assert.ok(enabledChanged > 0, 'atmosphere enable control must change output');
      const missOn = captures[captureArtifactKey('miss-on', primaryArm)];
      const missOff = captures[captureArtifactKey('miss-off', primaryArm)];
      let missEnabledChanged = 0;
      for (let i = 0; i < W * H * 8; i += 2) if (missOff[i] !== missOn[i] || missOff[i + 1] !== missOn[i + 1]) missEnabledChanged++;
      assert.equal(missEnabledChanged, 0, 'resolved-only atmosphere must not change miss pixels');
      let missResolvedDiff = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, onPx = isActivePixel(x, y, i);
        if (!onPx) continue;
        if (!missOn.subarray(i * 8, i * 8 + 6).equals(on.subarray(i * 8, i * 8 + 6))) missResolvedDiff++;
      }
      assert.ok(missResolvedDiff > 0, 'miss vs resolved surface discriminator must change active pixels');
      const median = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
      const timingMs = Object.fromEntries(FRAME_CONTROLS.map(c => {
        const t = timingsByControl[c.id];
        const warmArms = Object.fromEntries(timingArms.map(arm => {
          const samples = t[arm];
          const warm = Math.max(0, samples.length - 2);
          return [arm, { median: median(samples.slice(warm)), samples: samples.length }];
        }));
        return [c.id, warmArms];
      }));
      assert.equal(await device.popErrorScope(), null);
      scoped = false;
      assert.deepEqual(errors, []);
      const priorPairLimiter = safeStep ? limiterCountStats?.['resolved-on']?.baseline : null;
      result = {
        executionPassed: true, harnessRevision: HARNESS_REVISION, adapter: adapter.info.description,
        width: W, height: H, viewWidth: VIEW_W, viewHeight: VIEW_H, eyeOffset: EYE_OFFSET,
        preflight, compileMs, pairSingleDiff, maxHalfDelta, enabledChanged, missEnabledChanged, missResolvedDiff,
        cameraHeight, timingMs,
        controls: FRAME_CONTROLS.map(c => c.id), errors,
        diagnosticCounts, traceCountStats, diagnosticLimiter, limiterCountStats, safeStep,
        safeStepRgbDrift, horizonSafeStepRgbDrift, safeStepRejected, safeStepHorizonRejected,
        safeStepHorizonControlId: safeStep ? SAFE_STEP_HORIZON_CONTROL_ID : null,
        priorPairLimiterObservation: safeStep ? { retries: 15440, rateLimitedSteps: 30880, zCapSteps: 0 } : null,
        observedBaselineLimiter: priorPairLimiter ? {
          retryTotal: priorPairLimiter.retryTotal,
          stepPartitionTotal: priorPairLimiter.stepPartitionTotal,
          zStepTotal: priorPairLimiter.zStepTotal,
          capTraceTotal: traceCountStats?.['resolved-on']?.baseline?.capTotal ?? null,
        } : null,
        baselineShaderSha256: { pair: pairBaselineSha, single: singleBaselineSha },
        ordinaryAccepted: false, performanceAccepted: false, visualAccepted: false,
        traceCountsAccepted: false, limiterCountsAccepted: false,
        safeStepAccepted: safeStep && !safeStepRejected && !safeStepHorizonRejected,
      };
      if (safeStep && (safeStepRejected || safeStepHorizonRejected)) {
        result.safeStepRejectLabel = 'safe-step-overrelax-ablation-rgb-drift';
      }
    } catch (e) { failure = e; }
    const cleanup = [];
    try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(String(e)); }
    if (scoped) try { const e = await device.popErrorScope(); if (e) cleanup.push(String(e.message)); } catch (e) { cleanup.push(String(e)); }
    for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(String(e)); }
    closing = true;
    device.destroy();
    await device.lost;
    device.removeEventListener('uncapturederror', onError);
    await save('errors.json', JSON.stringify({ errors, failure: failure ? String(failure.stack) : null, cleanup }, null, 2));
    if (failure || cleanup.length) throw new AggregateError([failure, ...cleanup].filter(Boolean), 'Rocket pair atmosphere AB failed');
    assert.deepEqual(errors, []);
    return result;
  });
  await save('report.json', JSON.stringify({ ...report, pins }, null, 2));
  return report;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({
    passed: r.executionPassed, harnessRevision: HARNESS_REVISION, diagnosticCounts: r.diagnosticCounts,
    diagnosticLimiter: r.diagnosticLimiter, safeStep: r.safeStep, pairSingleDiff: r.pairSingleDiff,
    safeStepRgbDrift: r.safeStepRgbDrift, horizonSafeStepRgbDrift: r.horizonSafeStepRgbDrift,
    safeStepRejected: r.safeStepRejected, safeStepAccepted: r.safeStepAccepted,
    maxHalfDelta: r.maxHalfDelta, timingMs: r.timingMs, compileMs: r.compileMs,
    traceCountStats: r.traceCountStats, limiterCountStats: r.limiterCountStats,
    observedBaselineLimiter: r.observedBaselineLimiter,
  }))).catch(e => { console.error(e); process.exitCode = 1; });
}
