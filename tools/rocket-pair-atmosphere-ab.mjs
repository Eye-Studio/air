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

export const HARNESS_REVISION = 'rocket-glo30-atmosphere-pair-ab-v6-dawn-schema4-field-elision';
export const DIAGNOSTIC_MODE = 'diagnostic';
export const DIAGNOSTIC_LIMITER_MODE = 'diagnostic-limiter';
export const SAFE_STEP_MODE = 'safe-step';
export const CAPTURED_REPLAY_MODE = 'captured-replay';
export const CAPTURED_REPLAY_SAFE_STEP_MODE = 'captured-replay-safe-step';
export const ADAPTIVE_OVERRELAX_MODE = 'adaptive-overrelax';
export const CAPTURED_REPLAY_ADAPTIVE_OVERRELAX_MODE = 'captured-replay-adaptive-overrelax';
export const POINT_PARENT_ELISION_MODE = 'point-parent-elision';
export const CAPTURED_REPLAY_POINT_PARENT_ELISION_MODE = 'captured-replay-point-parent-elision';
/** Inline capture schema (browser stratified primary export, not a work-admission certificate). */
export const CAPTURE_PAYLOAD_FORMAT = 'u32le-base64:124-uniform-words,128-depth-word-and-half-flag-pairs';
export const REPRESENTATIVE_CAPTURE_SERIAL = 35710;
export const REPRESENTATIVE_CAPTURE_PAYLOAD_SHA256 =
  'bbb131e962d6c855b69823ce78e07ff112a002d7fba7b21e1ee0192887436c6b';
export const CAPTURED_REPLAY_SLOT_COLS = 16;
export const CAPTURED_REPLAY_SLOT_ROWS = 8;
export const CAPTURED_REPLAY_SLOT_COUNT = CAPTURED_REPLAY_SLOT_COLS * CAPTURED_REPLAY_SLOT_ROWS;
export const CAPTURED_REPLAY_SCOPE =
  'Bounded replay of captured Rocket stratified primary rays (depth+flags only) through pair schema4 relief with renderOrigin/bodyCenter from the 124-word uniform block; full-frame cell-center pixels drive proScreenUv/proCameraRay while gbuf slots stay 16x8. Not bit-identical norms/colors/terrain buffers or browser FPS.';
export const SCOPE = 'Exact shared atmosphereMain on verified Copernicus 2879/2880 pair vs same-position single-point-v3 actor tile + ETOPO parent; tiny deterministic controls; alternating pair/single timestamps on one D3D12 device. Optional Dawn trace-count diagnostic copies canonical intersectGlobalReliefDistance instrumentation (native/tools/assemble-shaders.mjs AIR_QA_ATMOSPHERE_TRACE_COUNTS) into separate pipelines; optional limiter-counter diagnostic instruments the same intersect loop only (trace.z/rdLen vs abs(f)/rate*factor partition, retry branch) on untimed pipelines writing fxColor. Optional safe-step mode ablates only GLOBAL_RELIEF_OVERRELAX on schema4 pair baseline vs 1.0 with same packet/frame/bindings, untimed counter passes, and exact active RGB16f equality. Optional adaptive-overrelax mode patches intersectGlobalReliefDistance only in lab WGSL: retain GLOBAL_RELIEF_OVERRELAX=1.5 until two consecutive actual overrelax certificate rejections (streak not cleared on mandated safe retry), then a bounded factor=1.0 cooldown before resuming probes; baseline bytes unchanged when mode off. Optional captured-replay mode replays representative stratified primary rays through pair relief only (CAPTURED_REPLAY_SCOPE). Optional point-parent-elision mode patches only schema4 globalReliefField: exact actor weight one and actor mask zero uses actor height and skips unused parent/camera queries; otherwise canonical arithmetic with one actor sample. Same-pair RGB/counter controls, single-v3 and atmosphere-off exact bytes. Not browser FPS, HDR gate, or native parity.';
/** Single shared relaxation constant in assembled global-relief trace (fail closed on drift). */
export const GLOBAL_RELIEF_OVERRELAX_BASELINE = 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;';
export const GLOBAL_RELIEF_OVERRELAX_SAFE_STEP = 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.0;';
export const SAFE_STEP_ARMS = Object.freeze(['baseline', 'safe-step']);
export const ADAPTIVE_OVERRELAX_ARMS = Object.freeze(['baseline', 'adaptive-overrelax']);
export const POINT_PARENT_ELISION_ARMS = Object.freeze(['baseline', 'point-parent-elision']);
/** Lab-only consecutive overrelax failure policy (fail closed on drift vs global-relief.js). */
export const ADAPTIVE_OVERRELAX_STREAK_LIMIT = 2;
export const ADAPTIVE_OVERRELAX_COOLDOWN_ITERS = 4;
export const ADAPTIVE_OVERRELAX_PRIVATE_HEADER = `const QA_ADAPTIVE_OVERRELAX_STREAK_LIMIT: u32 = ${ADAPTIVE_OVERRELAX_STREAK_LIMIT}u;
const QA_ADAPTIVE_OVERRELAX_COOLDOWN: u32 = ${ADAPTIVE_OVERRELAX_COOLDOWN_ITERS}u;
`;
export const ADAPTIVE_OVERRELAX_FACTOR_LINE = '    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);';
export const ADAPTIVE_OVERRELAX_FACTOR_PATCH = `    let qaAdaptiveForceSafe = retryConservative || qaAdaptiveCooldown > 0u;
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, qaAdaptiveForceSafe);`;
export const ADAPTIVE_OVERRELAX_RETRY_INIT = '  var retryConservative = false;';
export const ADAPTIVE_OVERRELAX_RETRY_INIT_PATCH = `  var retryConservative = false;
  var qaAdaptiveRejectStreak = 0u;
  var qaAdaptiveCooldown = 0u;`;
export const ADAPTIVE_OVERRELAX_CERTIFICATE_BLOCK = `    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
      continue;
    }
    retryConservative = false;`;
export const ADAPTIVE_OVERRELAX_CERTIFICATE_PATCH = `    let qaAdaptiveWasMandatorySafe = retryConservative;
    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      qaAdaptiveRejectStreak += 1u;
      if (qaAdaptiveRejectStreak >= QA_ADAPTIVE_OVERRELAX_STREAK_LIMIT) {
        qaAdaptiveCooldown = QA_ADAPTIVE_OVERRELAX_COOLDOWN;
        qaAdaptiveRejectStreak = 0u;
      }
      retryConservative = true;
      continue;
    }
    retryConservative = false;
    if (qaAdaptiveCooldown > 0u) {
      qaAdaptiveCooldown -= 1u;
    }
    if (!qaAdaptiveWasMandatorySafe) {
      qaAdaptiveRejectStreak = 0u;
    }`;
/** Observed synthetic pad vs captured replay 35710 baseline (not acceptance by assembly). */
export const ADAPTIVE_OVERRELAX_OBSERVED_SYNTHETIC = Object.freeze({
  rateLimitedSteps: 30_880, retries: 15_440, queries: 864,
});
export const ADAPTIVE_OVERRELAX_OBSERVED_CAPTURED = Object.freeze({
  serial: REPRESENTATIVE_CAPTURE_SERIAL,
  rateLimitedSteps: 10_874, retries: 0, neverOverrelaxSteps: 14_786, queries: 1152,
});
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

/**
 * Lab-only adaptive overrelax: preserve min(cap,rate), iteration cap, and factor=1 safe path;
 * throttle repeated certificate failures without changing GLOBAL_RELIEF_OVERRELAX constant.
 */
export function applyAtmosphereAdaptiveOverrelax(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  if (code.includes('qaAdaptiveRejectStreak')) throw Error('Adaptive overrelax patch already present');
  const trace = functionRange(code, 'intersectGlobalReliefDistance').text;
  if (trace.split(ADAPTIVE_OVERRELAX_FACTOR_LINE).length !== 2
      || trace.split(ADAPTIVE_OVERRELAX_RETRY_INIT).length !== 2
      || trace.split(ADAPTIVE_OVERRELAX_CERTIFICATE_BLOCK).length !== 2) {
    throw Error('Atmosphere adaptive overrelax anchors changed');
  }
  const traced = trace
    .replace(ADAPTIVE_OVERRELAX_RETRY_INIT, ADAPTIVE_OVERRELAX_RETRY_INIT_PATCH)
    .replace(ADAPTIVE_OVERRELAX_FACTOR_LINE, ADAPTIVE_OVERRELAX_FACTOR_PATCH)
    .replace(ADAPTIVE_OVERRELAX_CERTIFICATE_BLOCK, ADAPTIVE_OVERRELAX_CERTIFICATE_PATCH);
  return ADAPTIVE_OVERRELAX_PRIVATE_HEADER + code.replace(trace, traced);
}

export function stripAtmosphereAdaptiveOverrelax(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  if (!code.startsWith(ADAPTIVE_OVERRELAX_PRIVATE_HEADER)) throw Error('Adaptive overrelax header missing');
  let stripped = code.slice(ADAPTIVE_OVERRELAX_PRIVATE_HEADER.length);
  const trace = functionRange(stripped, 'intersectGlobalReliefDistance').text;
  if (trace.split(ADAPTIVE_OVERRELAX_FACTOR_PATCH).length !== 2
      || trace.split(ADAPTIVE_OVERRELAX_RETRY_INIT_PATCH).length !== 2
      || trace.split(ADAPTIVE_OVERRELAX_CERTIFICATE_PATCH).length !== 2) {
    throw Error('Adaptive overrelax instrumentation body missing');
  }
  const restored = trace
    .replace(ADAPTIVE_OVERRELAX_RETRY_INIT_PATCH, ADAPTIVE_OVERRELAX_RETRY_INIT)
    .replace(ADAPTIVE_OVERRELAX_FACTOR_PATCH, ADAPTIVE_OVERRELAX_FACTOR_LINE)
    .replace(ADAPTIVE_OVERRELAX_CERTIFICATE_PATCH, ADAPTIVE_OVERRELAX_CERTIFICATE_BLOCK);
  return stripped.replace(trace, restored);
}

export function adaptiveOverrelaxDiagnosticCaptureArtifactKey(controlId, arm, kind) {
  return `${captureArtifactKey(controlId, arm)}__adaptive-${kind}`;
}

/** Fail closed on drift in actual schema4 globalReliefField point block (not moat/overrelax). */
export const GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANONICAL = `  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let sample = globalReliefPointSample(pos);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);
    }
  }`;
export const GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANDIDATE = `  if (globalRelief[0] >= 3.0) {
    let sample = globalReliefPointSample(pos);
    if (globalRelief[0] == 4.0) {
      let actorMask = globalReliefPointActorMask(pos);
      if (sample.y == 1.0 && actorMask == 0.0) {
        return globalReliefRadialAltitude(pos) - sample.x;
      }
      let parentHeight = height;
      height = mix(height, sample.x, sample.y);
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * actorMask;
    } else {
      height = mix(height, sample.x, sample.y);
    }
  }`;
export const POINT_PARENT_ELISION_HEADER = '// atmosphereSchema4FieldElision:weight-one-mask-zero-v1\n';

/**
 * Lab-only schema4 field elision: at exact actor weight one and mask zero, return actor height
 * without parent/camera relief queries; else canonical order with one actor sample read.
 */
export function applyAtmospherePointParentElision(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  if (code.includes('atmosphereSchema4FieldElision:')) throw Error('Point-parent elision patch already present');
  const fieldRange = functionRange(code, 'globalReliefField');
  if (!fieldRange?.text || fieldRange.text.split(GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANONICAL).length !== 2) {
    throw Error('Atmosphere schema4 field elision anchors changed');
  }
  const patchedField = fieldRange.text.replace(
    GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANONICAL,
    GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANDIDATE,
  );
  return POINT_PARENT_ELISION_HEADER + code.replace(fieldRange.text, patchedField);
}

export function stripAtmospherePointParentElision(code, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  if (!code.startsWith(POINT_PARENT_ELISION_HEADER)) throw Error('Point-parent elision header missing');
  const stripped = code.slice(POINT_PARENT_ELISION_HEADER.length);
  const fieldRange = functionRange(stripped, 'globalReliefField');
  if (!fieldRange?.text || fieldRange.text.split(GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANDIDATE).length !== 2) {
    throw Error('Point-parent elision body missing');
  }
  const restoredField = fieldRange.text.replace(
    GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANDIDATE,
    GLOBAL_RELIEF_FIELD_POINT_BLOCK_CANONICAL,
  );
  return stripped.replace(fieldRange.text, restoredField);
}

export function assertOnlyGlobalReliefFieldElisionDiff(baseline, candidate, functionRange) {
  const expected = applyAtmospherePointParentElision(baseline, functionRange);
  assert.equal(candidate, expected, 'point-parent elision must change only globalReliefField block');
  const unchanged = ['globalReliefTraceSample', 'intersectGlobalReliefDistance', 'globalReliefPointActorMask'];
  for (const name of unchanged) {
    assert.equal(functionRange(baseline, name).text, functionRange(candidate, name).text, name);
  }
}

export function pointParentElisionDiagnosticCaptureArtifactKey(controlId, arm, kind) {
  return `${captureArtifactKey(controlId, arm)}__point-parent-${kind}`;
}

function relaxCompareCandidateArm({ safeStep, adaptiveOverrelax, pointParentElision }) {
  if (pointParentElision) return 'point-parent-elision';
  if (safeStep) return 'safe-step';
  return 'adaptive-overrelax';
}

function relaxCompareCandidatePipeline(arm, ctx) {
  if (arm === 'baseline' || arm === 'pair') return ctx.pairPipeline;
  if (ctx.pointParentElision) return ctx.pairPointParentPipeline;
  if (ctx.safeStep) return ctx.pairSafeStepPipeline;
  return ctx.pairAdaptivePipeline;
}

export function safeStepDiagnosticCaptureArtifactKey(controlId, arm, kind) {
  return `${captureArtifactKey(controlId, arm)}__${kind}`;
}

export function capturedReplayCaptureArtifactKey(controlId, arm) {
  return `${captureArtifactKey(controlId, arm)}__captured-replay`;
}

export function stratifiedCellCenterPixel(col, row, width, height,
  cols = CAPTURED_REPLAY_SLOT_COLS, rows = CAPTURED_REPLAY_SLOT_ROWS) {
  if (!Number.isInteger(col) || col < 0 || col >= cols || !Number.isInteger(row) || row < 0 || row >= rows) {
    throw new RangeError('stratified col/row out of grid');
  }
  const y = Math.min(height - 1, Math.max(0, Math.floor(((row + 0.5) * height) / rows)));
  const x = Math.min(width - 1, Math.max(0, Math.floor(((col + 0.5) * width) / cols)));
  return Object.freeze({ x, y, col, row });
}

export function reconstructWorldBodyCenter(uniform) {
  assert.equal(uniform.length, 124, 'capture uniform must be 124 floats');
  return Object.freeze({
    x: Math.fround(uniform[60] + uniform[56]),
    y: Math.fround(uniform[61] + uniform[57]),
    z: Math.fround(uniform[62] + uniform[58]),
  });
}

export function rebuildReliefFrameFromCapture(uniform) {
  assert.equal(uniform.length, 124);
  return {
    bodyCenter: [Math.fround(uniform[56]), Math.fround(uniform[57]), Math.fround(uniform[58])],
    renderOrigin: [Math.fround(uniform[60]), Math.fround(uniform[61]), Math.fround(uniform[62])],
  };
}

export function capturedReplayScreenUvCpu(pixelX, pixelY, uniform, eyeOffsetX = uniform[2]) {
  const resX = uniform[0], resY = uniform[1];
  const fragX = pixelX + 0.5 - eyeOffsetX;
  const fragY = pixelY + 0.5;
  return Object.freeze({
    x: Math.fround((fragX - 0.5 * resX) / resY),
    y: Math.fround(-((fragY - 0.5 * resY) / resY)),
  });
}

export function capturedReplayCameraRayCpu(baseUv, uniform) {
  const fovScale = Math.tan((uniform[7] * RAD) * 0.5);
  const fwd = [uniform[72], uniform[73], uniform[74]];
  const right = [uniform[76], uniform[77], uniform[78]];
  const up = [uniform[80], uniform[81], uniform[82]];
  const rd = [
    fwd[0] + baseUv.x * fovScale * right[0] + baseUv.y * fovScale * up[0],
    fwd[1] + baseUv.x * fovScale * right[1] + baseUv.y * fovScale * up[1],
    fwd[2] + baseUv.x * fovScale * right[2] + baseUv.y * fovScale * up[2],
  ];
  const len = Math.hypot(...rd);
  assert.ok(len > 0, 'camera ray degenerate');
  return rd.map(v => Math.fround(v / len));
}

function capturedReplayResolutionWgsl(width, height) {
  return `fn uCapturedReplayFrameResolution() -> vec2f {
  return vec2f(${width}.0, ${height}.0);
}
fn capturedReplayScreenUv(pixel: vec2i) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uCapturedReplayFrameResolution()) / uCapturedReplayFrameResolution().y;
  baseUv.y = -baseUv.y;
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uCapturedReplayFrameResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}`;
}

function capturedReplayProPixelCoordWgsl(cols, rows) {
  return `fn proPixelCoord(gid: vec3u) -> vec2i {
  let local = vec2i(i32(gid.x), i32(gid.y));
  if (u32(local.x) >= ${cols}u || u32(local.y) >= ${rows}u) {
    return vec2i(-1, -1);
  }
  return local;
}`;
}

export const CAPTURED_REPLAY_ATMOSPHERE_BODY = `  let slot = proPixelCoord(gid);
  let slotDims = textureDimensions(gbufHit0);
  if (slot.x < 0 || u32(slot.x) >= slotDims.x || u32(slot.y) >= slotDims.y) { return; }
  let slotCoordinates = textureLoad(gbufHit3, slot);
  let pixel = vec2i(i32(slotCoordinates.x), i32(slotCoordinates.y));
  let baseUv = capturedReplayScreenUv(pixel);
  let hit = loadPrimaryHit(slot);
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let staged = textureLoad(fxTemp, slot);
  var color = staged.rgb;
  if (!waterContains(uCamPos())) {
    color = applyProEffectsAtmos(rd, hit, color, hit.t, true);
  }
  textureStore(fxColor, slot, vec4f(color, 1.0));`;

export const CAPTURED_REPLAY_ATMOSPHERE_ANCHOR = `  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let staged = textureLoad(fxTemp, pixel);
  // Integrate only the primary segment. Secondary glass paths are shaded separately.
  // Half-float log distance can jump tens of kilometres at orbital distances.
  var color = staged.rgb;
  if (!waterContains(uCamPos())) {
    color = applyProEffectsAtmos(rd, hit, color, hit.t, true);
  }
  textureStore(fxColor, pixel, vec4f(color, 1.0));`;

export function applyCapturedReplayAtmospherePatch(code, capture, functionRange) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  if (!capture?.frame) throw TypeError('decoded capture required');
  const main = functionRange(code, 'atmosphereMain').text;
  const ppc = functionRange(code, 'proPixelCoord').text;
  if (!main.includes(CAPTURED_REPLAY_ATMOSPHERE_ANCHOR) || code.split(CAPTURED_REPLAY_ATMOSPHERE_ANCHOR).length !== 2) {
    throw Error('Atmosphere captured-replay anchors changed');
  }
  const { width, height, slotCols, slotRows } = capture.frame;
  const patched = code
    .replace(main, main.replace(CAPTURED_REPLAY_ATMOSPHERE_ANCHOR, CAPTURED_REPLAY_ATMOSPHERE_BODY))
    .replace(ppc, capturedReplayProPixelCoordWgsl(slotCols, slotRows));
  return capturedReplayResolutionWgsl(width, height) + '\n' + patched;
}

export function decodeRocketPairCaptureDocument(doc) {
  if (!doc || typeof doc !== 'object') throw TypeError('capture document required');
  if (doc.format !== CAPTURE_PAYLOAD_FORMAT) throw Error(`Unsupported capture format ${String(doc.format)}`);
  if (!Number.isInteger(doc.serial) || doc.serial <= 0) throw Error('capture serial required');
  if (!Number.isInteger(doc.generation) || doc.generation <= 0) throw Error('capture generation required');
  if (doc.profile !== 'point-pair-v3-v4') throw Error('capture profile must be point-pair-v3-v4');
  if (!Array.isArray(doc.grid) || doc.grid.length !== 2
      || doc.grid[0] !== CAPTURED_REPLAY_SLOT_COLS || doc.grid[1] !== CAPTURED_REPLAY_SLOT_ROWS) {
    throw Error('capture grid must be 16x8');
  }
  if (!Number.isInteger(doc.width) || !Number.isInteger(doc.height) || doc.width <= 0 || doc.height <= 0) {
    throw Error('capture dimensions required');
  }
  if (typeof doc.payload !== 'string' || !doc.payload) throw Error('capture payload required');
  const payload = Buffer.from(doc.payload, 'base64');
  const expectedBytes = (124 + CAPTURED_REPLAY_SLOT_COUNT * 2) * 4;
  if (payload.length !== expectedBytes) {
    throw Error(`capture payload byte length ${payload.length} != ${expectedBytes}`);
  }
  const payloadSha256 = createHash('sha256').update(payload).digest('hex');
  const f32 = new Float32Array(payload.buffer, payload.byteOffset, payload.length / 4);
  const u32 = new Uint32Array(payload.buffer, payload.byteOffset, payload.length / 4);
  const uniform = Float32Array.from(f32.subarray(0, 124));
  if (uniform[0] !== doc.width || uniform[1] !== doc.height) {
    throw Error('capture header width/height mismatch uniform block');
  }
  const samples = [];
  let hits = 0, misses = 0, minHit = Infinity, maxHit = -Infinity;
  for (let index = 0; index < CAPTURED_REPLAY_SLOT_COUNT; index++) {
    const col = index % CAPTURED_REPLAY_SLOT_COLS;
    const row = Math.floor(index / CAPTURED_REPLAY_SLOT_COLS);
    const pixel = stratifiedCellCenterPixel(col, row, doc.width, doc.height);
    const depth = f32[124 + index * 2];
    const flagsU16 = u32[124 + index * 2 + 1] & 0xffff;
    const miss = !(Number.isFinite(depth) && depth >= 0);
    if (miss) misses++;
    else {
      hits++;
      minHit = Math.min(minHit, depth);
      maxHit = Math.max(maxHit, depth);
    }
    samples.push(Object.freeze({
      index, col, row, x: pixel.x, y: pixel.y, depth, flagsU16, miss,
    }));
  }
  if (uniform[46] <= 0.5) throw Error('capture rejects atmosphere-disabled uniform');
  const worldBody = reconstructWorldBodyCenter(uniform);
  return Object.freeze({
    format: doc.format,
    serial: doc.serial,
    generation: doc.generation,
    width: doc.width,
    height: doc.height,
    grid: Object.freeze(doc.grid.slice()),
    profile: doc.profile,
    payloadSha256,
    uniform,
    samples: Object.freeze(samples),
    hits,
    misses,
    hitDepthSpanM: hits ? Object.freeze({ min: minHit, max: maxHit }) : null,
    worldBodyCenter: worldBody,
    frame: Object.freeze({
      width: doc.width,
      height: doc.height,
      slotCols: CAPTURED_REPLAY_SLOT_COLS,
      slotRows: CAPTURED_REPLAY_SLOT_ROWS,
    }),
    reliefFrame: rebuildReliefFrameFromCapture(uniform),
  });
}

export async function loadRocketPairCapture(capturePath) {
  assert.ok(capturePath && isAbsolute(capturePath), 'Absolute capture path required');
  if (!existsSync(capturePath)) throw Error(`Missing capture ${capturePath}`);
  const raw = JSON.parse(await readFile(capturePath, 'utf8'));
  const capture = decodeRocketPairCaptureDocument(raw);
  if (capture.serial === REPRESENTATIVE_CAPTURE_SERIAL) {
    assert.equal(capture.payloadSha256, REPRESENTATIVE_CAPTURE_PAYLOAD_SHA256);
    assert.equal(capture.hits, 96);
    assert.equal(capture.misses, 32);
    assert.ok(capture.hitDepthSpanM.min >= 131 && capture.hitDepthSpanM.max <= 830.5,
      'representative capture depth span');
  }
  return capture;
}

export function validateCapturedReplayRayCpu(capture) {
  let minDepth = Infinity, maxDepth = -Infinity;
  for (const sample of capture.samples) {
    const uv = capturedReplayScreenUvCpu(sample.x, sample.y, capture.uniform);
    const rd = capturedReplayCameraRayCpu(uv, capture.uniform);
    assert.ok(rd.every(Number.isFinite));
    const pixel = stratifiedCellCenterPixel(sample.col, sample.row, capture.width, capture.height);
    assert.equal(pixel.x, sample.x);
    assert.equal(pixel.y, sample.y);
    if (!sample.miss) {
      minDepth = Math.min(minDepth, sample.depth);
      maxDepth = Math.max(maxDepth, sample.depth);
    }
  }
  return Object.freeze({ samples: capture.samples.length, hitDepthSpanM: { min: minDepth, max: maxDepth } });
}

export function buildCapturedReplayStagingMetadata(capture) {
  return Object.freeze({
    harnessRevision: HARNESS_REVISION,
    scope: CAPTURED_REPLAY_SCOPE,
    capture: {
      serial: capture.serial,
      generation: capture.generation,
      profile: capture.profile,
      payloadSha256: capture.payloadSha256,
      hits: capture.hits,
      misses: capture.misses,
      hitDepthSpanM: capture.hitDepthSpanM,
      worldBodyCenter: capture.worldBodyCenter,
      reliefFrame: capture.reliefFrame,
    },
    slots: capture.samples.map(s => Object.freeze({
      index: s.index, slot: { x: s.col, y: s.row }, fullFramePixel: { x: s.x, y: s.y },
      depthM: s.miss ? null : s.depth, flagsU16: s.flagsU16, miss: s.miss,
    })),
  });
}

function writeCaptureUniforms(device, buffer, uniform) {
  assert.equal(uniform.length, 124);
  assertFiniteUniform(uniform);
  device.queue.writeBuffer(buffer, 0, uniform, 0, 124);
}

function seedCapturedReplayTargets(device, textures, capture, control, poisonBuf) {
  const slotW = CAPTURED_REPLAY_SLOT_COLS;
  const slotH = CAPTURED_REPLAY_SLOT_ROWS;
  const hit = new Float32Array(slotW * slotH * 4);
  const half = new Uint16Array(slotW * slotH * 4);
  const meta = new Float32Array(slotW * slotH * 4);
  const staged = new Uint16Array(slotW * slotH * 4);
  for (let i = 0; i < slotW * slotH; i++) half.fill(0x3c00, i * 4, i * 4 + 1);
  for (const sample of capture.samples) {
    const i = sample.row * slotW + sample.col;
    const depth = control.miss ? -1 : (sample.miss ? -1 : sample.depth);
    hit.set([0, 0, 1, depth], i * 4);
    meta.set([sample.x, sample.y, 0, 0], i * 4);
    const flagsHalf = sample.flagsU16 & 0xffff;
    half[i * 4 + 1] = flagsHalf;
    half[i * 4 + 2] = 0xbc00; // packHitFlags stub channel
    staged.set([0x3000, 0x3400, 0x3800, 0x3c00], i * 4);
  }
  device.queue.writeTexture({ texture: textures.get(0) }, hit, { bytesPerRow: slotW * 16 }, [slotW, slotH]);
  for (const binding of [1, 2, 3]) {
    device.queue.writeTexture({ texture: textures.get(binding) },
      binding === 3 ? meta : half, { bytesPerRow: slotW * 8 }, [slotW, slotH]);
  }
  device.queue.writeTexture({ texture: textures.get(9) }, staged, { bytesPerRow: slotW * 8 }, [slotW, slotH]);
  device.queue.writeTexture({ texture: textures.get(5) }, poisonBuf, { bytesPerRow: slotW * 8 }, [slotW, slotH]);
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
export function instrumentAtmosphereLimiterCounts(code, functionRange, { capturedSlot = false } = {}) {
  if (typeof functionRange !== 'function') throw TypeError('functionRange required');
  const trace = functionRange(code, 'intersectGlobalReliefDistance').text;
  const loop = TRACE_COUNT_LOOP;
  const store = capturedSlot ? TRACE_COUNT_COLOR_STORE.replace('fxColor, pixel,', 'fxColor, slot,') : TRACE_COUNT_COLOR_STORE;
  const diagnosticStore = capturedSlot ? LIMITER_DIAGNOSTIC_STORE.replace('fxColor, pixel,', 'fxColor, slot,') : LIMITER_DIAGNOSTIC_STORE;
  if (trace.split(loop).length !== 2 || trace.split(LIMITER_STEP_T).length !== 2
      || trace.split(LIMITER_RETRY_CONTINUE).length !== 2 || code.split(store).length !== 2) {
    throw Error('Atmosphere limiter count anchors changed');
  }
  const traced = trace
    .replace(TRACE_COUNT_TRACE_MISS_LET, '  qaLimiterQueries += 1u;\n  let miss = -1.0;')
    .replace(LIMITER_STEP_T, LIMITER_STEP_T_INSTRUMENTED)
    .replace(LIMITER_RETRY_CONTINUE, LIMITER_RETRY_INSTRUMENTED);
  return LIMITER_PRIVATE_VARS + code.replace(trace, traced).replace(store, diagnosticStore);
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

export function summarizeDiagnosticLimiterReadback(raw, control, layout = {}) {
  const width = layout.width ?? W;
  const height = layout.height ?? H;
  const capturedReplayLayout = layout.capturedReplay === true;
  let active = 0, touched = 0, poisoned = 0, queryTotal = 0, zStepTotal = 0, rateStepTotal = 0, retryTotal = 0;
  let stepPartitionTotal = 0, maxQueries = 0, offMissZero = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const on = capturedReplayLayout ? true : isActivePixel(x, y, i);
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

function countActiveRgbHalfDrift(ref, cand, layout = {}) {
  const width = layout.width ?? W;
  const height = layout.height ?? H;
  const capturedReplayLayout = layout.capturedReplay === true;
  let driftChannels = 0, maxHalfDelta = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const on = capturedReplayLayout ? true : isActivePixel(x, y, i);
    if (!on) continue;
    for (let c = 0; c < 3; c++) {
      const a = decodeHalf(ref.readUInt16LE(i * 8 + c * 2)), b = decodeHalf(cand.readUInt16LE(i * 8 + c * 2));
      if (a !== b) driftChannels++;
      maxHalfDelta = Math.max(maxHalfDelta, Math.abs(a - b));
    }
  }
  return { driftChannels, maxHalfDelta };
}

function summarizeReadback(raw, control, layout = {}) {
  const width = layout.width ?? W;
  const height = layout.height ?? H;
  const capturedReplayLayout = layout.capturedReplay === true;
  let active = 0, changed = 0, poisoned = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const on = capturedReplayLayout
      ? true
      : isActivePixel(x, y, i);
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
  const [dawn, output, mode, capturePath] = argv;
  if (!dawn || !output || !isAbsolute(dawn) || !isAbsolute(output)) throw Error('Absolute Dawn module and output required');
  const diagnosticCounts = mode === DIAGNOSTIC_MODE;
  const diagnosticLimiter = mode === DIAGNOSTIC_LIMITER_MODE;
  const capturedReplaySafeStep = mode === CAPTURED_REPLAY_SAFE_STEP_MODE;
  const capturedReplayAdaptive = mode === CAPTURED_REPLAY_ADAPTIVE_OVERRELAX_MODE;
  const capturedReplayPointParent = mode === CAPTURED_REPLAY_POINT_PARENT_ELISION_MODE;
  const capturedReplay = mode === CAPTURED_REPLAY_MODE || capturedReplaySafeStep || capturedReplayAdaptive
    || capturedReplayPointParent;
  const safeStep = mode === SAFE_STEP_MODE || capturedReplaySafeStep;
  const adaptiveOverrelax = mode === ADAPTIVE_OVERRELAX_MODE || capturedReplayAdaptive;
  const pointParentElision = mode === POINT_PARENT_ELISION_MODE || capturedReplayPointParent;
  const relaxCompare = safeStep || adaptiveOverrelax || pointParentElision;
  const compareArms = safeStep ? SAFE_STEP_ARMS
    : (adaptiveOverrelax ? ADAPTIVE_OVERRELAX_ARMS
      : (pointParentElision ? POINT_PARENT_ELISION_ARMS : null));
  const knownModes = new Set([
    undefined, DIAGNOSTIC_MODE, DIAGNOSTIC_LIMITER_MODE, SAFE_STEP_MODE,
    CAPTURED_REPLAY_MODE, CAPTURED_REPLAY_SAFE_STEP_MODE,
    ADAPTIVE_OVERRELAX_MODE, CAPTURED_REPLAY_ADAPTIVE_OVERRELAX_MODE,
    POINT_PARENT_ELISION_MODE, CAPTURED_REPLAY_POINT_PARENT_ELISION_MODE,
  ]);
  if (!knownModes.has(mode)) {
    throw Error(`Unknown mode ${mode}; use ${DIAGNOSTIC_MODE}, ${DIAGNOSTIC_LIMITER_MODE}, ${SAFE_STEP_MODE}, ${CAPTURED_REPLAY_MODE}, ${CAPTURED_REPLAY_SAFE_STEP_MODE}, ${ADAPTIVE_OVERRELAX_MODE}, ${CAPTURED_REPLAY_ADAPTIVE_OVERRELAX_MODE}, ${POINT_PARENT_ELISION_MODE}, or ${CAPTURED_REPLAY_POINT_PARENT_ELISION_MODE}`);
  }
  if ([safeStep, adaptiveOverrelax, pointParentElision].filter(Boolean).length > 1) {
    throw Error('Only one relax-compare ablation mode at a time');
  }
  if (capturedReplay && (!capturePath || !isAbsolute(capturePath))) {
    throw Error('Absolute capture path required for captured-replay modes');
  }
  if ((diagnosticCounts || diagnosticLimiter) && capturePath) {
    throw Error('Captured replay mode cannot combine with trace/limiter diagnostic modes');
  }
  const worktree = fileURLToPath(new URL('..', import.meta.url));
  const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;
  if (!assetRoot) throw Error('Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root');
  const context = await loadPadReliefContext(worktree, assetRoot);
  const preflight = preflightPadContext(context);
  let capture = null;
  let replayRayValidation = null;
  if (capturedReplay) {
    capture = await loadRocketPairCapture(capturePath);
    replayRayValidation = validateCapturedReplayRayCpu(capture);
  }
  const frameControls = capturedReplay
    ? FRAME_CONTROLS.filter(c => c.id === 'resolved-on' || c.id === 'resolved-off')
    : FRAME_CONTROLS;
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
  await save('preflight.json', JSON.stringify({
    harnessRevision: HARNESS_REVISION, preflight, scope: SCOPE,
    capturedReplay, capture: capture ? { serial: capture.serial, payloadSha256: capture.payloadSha256 } : null,
    replayRayValidation,
  }, null, 2));
  if (capture) {
    await save('captured-replay-metadata.json', JSON.stringify(buildCapturedReplayStagingMetadata(capture), null, 2));
    await save('captured-replay-payload.bin', Buffer.from(capture.uniform.buffer, capture.uniform.byteOffset, 124 * 4));
  }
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
      const texW = capturedReplay ? CAPTURED_REPLAY_SLOT_COLS : W;
      const texH = capturedReplay ? CAPTURED_REPLAY_SLOT_ROWS : H;
      const readRowBytes = Math.ceil(texW * 8 / 256) * 256;
      const readTight = buffer => {
        const padded = Buffer.from(buffer.getMappedRange());
        const tight = Buffer.alloc(texW * texH * 8);
        for (let y = 0; y < texH; y++) padded.copy(tight, y * texW * 8, y * readRowBytes, y * readRowBytes + texW * 8);
        return tight;
      };
      const viewW = capturedReplay ? CAPTURED_REPLAY_SLOT_COLS : VIEW_W;
      const viewH = capturedReplay ? CAPTURED_REPLAY_SLOT_ROWS : VIEW_H;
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
      const range = root.EngineWgslModuleSelector.functionRange;
      let pairExecCode = pairCode;
      if (capturedReplay) {
        pairExecCode = applyCapturedReplayAtmospherePatch(pairCode, capture, range);
        assert.notEqual(pairExecCode, pairCode);
        await save('pair-atmosphere-captured-replay.wgsl', pairExecCode);
      }
      const pairPipeline = await compile(pairExecCode, 'pair-atmosphere');
      const singlePipeline = (relaxCompare || capturedReplay) ? null : await compile(singleCode, 'single-atmosphere');
      let pairSafeStepCode = null, pairSafeStepPipeline = null;
      let pairAdaptiveCode = null, pairAdaptivePipeline = null;
      let pairPointParentCode = null, pairPointParentPipeline = null;
      if (safeStep) {
        pairSafeStepCode = applyAtmosphereSafeStepOverrelax(pairExecCode);
        assertOnlyOverrelaxConstantDiff(pairExecCode, pairSafeStepCode);
        assert.equal(createHash('sha256').update(pairCode).digest('hex'), pairBaselineSha);
        await save('pair-atmosphere-safe-step.wgsl', pairSafeStepCode);
        pairSafeStepPipeline = await compile(pairSafeStepCode, 'pair-atmosphere-safe-step');
      }
      if (adaptiveOverrelax) {
        pairAdaptiveCode = applyAtmosphereAdaptiveOverrelax(pairExecCode, range);
        assert.notEqual(pairAdaptiveCode, pairExecCode);
        assert.equal(stripAtmosphereAdaptiveOverrelax(pairAdaptiveCode, range), pairExecCode);
        assert.equal(createHash('sha256').update(pairCode).digest('hex'), pairBaselineSha);
        await save('pair-atmosphere-adaptive-overrelax.wgsl', pairAdaptiveCode);
        pairAdaptivePipeline = await compile(pairAdaptiveCode, 'pair-atmosphere-adaptive-overrelax');
      }
      if (pointParentElision) {
        pairPointParentCode = applyAtmospherePointParentElision(pairExecCode, range);
        assert.notEqual(pairPointParentCode, pairExecCode);
        assert.equal(stripAtmospherePointParentElision(pairPointParentCode, range), pairExecCode);
        assertOnlyGlobalReliefFieldElisionDiff(pairExecCode, pairPointParentCode, range);
        assert.equal(createHash('sha256').update(pairCode).digest('hex'), pairBaselineSha);
        await save('pair-atmosphere-point-parent-elision.wgsl', pairPointParentCode);
        pairPointParentPipeline = await compile(pairPointParentCode, 'pair-atmosphere-point-parent-elision');
      }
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
      let adaptiveTracePipelines = null, adaptiveLimiterPipelines = null;
      let pointParentTracePipelines = null, pointParentLimiterPipelines = null;
      if (safeStep && !capturedReplay) {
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
      if (adaptiveOverrelax && !capturedReplay) {
        const baselineTraceCode = instrumentAtmosphereTraceCounts(pairCode, range);
        const candidateTraceCode = instrumentAtmosphereTraceCounts(pairAdaptiveCode, range);
        const baselineLimiterCode = instrumentAtmosphereLimiterCounts(pairCode, range);
        const candidateLimiterCode = instrumentAtmosphereLimiterCounts(pairAdaptiveCode, range);
        assert.equal(stripAtmosphereLimiterCounts(baselineLimiterCode, range), pairCode);
        assert.equal(stripAtmosphereLimiterCounts(candidateLimiterCode, range), pairAdaptiveCode);
        await save('pair-atmosphere-adaptive-overrelax-trace-counts.wgsl', candidateTraceCode);
        await save('pair-atmosphere-adaptive-overrelax-limiter-counts.wgsl', candidateLimiterCode);
        adaptiveTracePipelines = {
          baseline: await compile(baselineTraceCode, 'pair-adaptive-baseline-trace-counts'),
          'adaptive-overrelax': await compile(candidateTraceCode, 'pair-adaptive-trace-counts'),
        };
        adaptiveLimiterPipelines = {
          baseline: await compile(baselineLimiterCode, 'pair-adaptive-baseline-limiter-counts'),
          'adaptive-overrelax': await compile(candidateLimiterCode, 'pair-adaptive-limiter-counts'),
        };
      }
      if (pointParentElision && !capturedReplay) {
        const baselineTraceCode = instrumentAtmosphereTraceCounts(pairCode, range);
        const candidateTraceCode = instrumentAtmosphereTraceCounts(pairPointParentCode, range);
        const baselineLimiterCode = instrumentAtmosphereLimiterCounts(pairCode, range);
        const candidateLimiterCode = instrumentAtmosphereLimiterCounts(pairPointParentCode, range);
        assert.equal(stripAtmosphereLimiterCounts(baselineLimiterCode, range), pairCode);
        assert.equal(stripAtmosphereLimiterCounts(candidateLimiterCode, range), pairPointParentCode);
        await save('pair-atmosphere-point-parent-elision-trace-counts.wgsl', candidateTraceCode);
        await save('pair-atmosphere-point-parent-elision-limiter-counts.wgsl', candidateLimiterCode);
        pointParentTracePipelines = {
          baseline: await compile(baselineTraceCode, 'pair-point-parent-baseline-trace-counts'),
          'point-parent-elision': await compile(candidateTraceCode, 'pair-point-parent-trace-counts'),
        };
        pointParentLimiterPipelines = {
          baseline: await compile(baselineLimiterCode, 'pair-point-parent-baseline-limiter-counts'),
          'point-parent-elision': await compile(candidateLimiterCode, 'pair-point-parent-limiter-counts'),
        };
      }
      const compileMs = performance.now() - compileStarted;
      const white = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
      const terrainArray = own(device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: terrainArray }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1, 1]);
      const sampler = device.createSampler();
      const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const textures = new Map(contract.layouts.atmosphere.map(e => [e.binding, own(device.createTexture({ size: [texW, texH], format: e.storageTexture.format, usage }))]));
      const targets = device.createBindGroup({ layout: targetLayout, entries: [...textures].map(([binding, t]) => ({ binding, resource: t.createView() })) });
      const sceneOwner = root.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 32, globalRelief: true });
      owned.push({ destroy: () => sceneOwner.dispose() });
      const uniform = own(device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const sceneGroupStatic = makeSceneBindGroup(device, sceneLayout, sceneEntries, sceneOwner, uniform,
        white.createView(), terrainArray.createView({ dimension: '2d-array' }), sampler);
      const poison = new Uint16Array(texW * texH * 4).fill(POISON);
      const eye = context.pose.eyeWorld;
      const reliefFrame = capturedReplay
        ? {
          bodyCenter: capture.reliefFrame.bodyCenter,
          renderOrigin: capture.reliefFrame.renderOrigin,
        }
        : { bodyCenter: [0, 0, 0], renderOrigin: eye };
      const cameraHeight = capturedReplay
        ? Math.fround(capture.uniform[59])
        : Math.fround(Math.hypot(...eye) - R);
      assert.ok(Number.isFinite(cameraHeight) && cameraHeight > 0);
      const basis = padCameraBasis(eye);
      const view = buildPadView(eye, basis, cameraHeight);
      const frame = buildFiniteAtmosphereFrame();
      const query = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const resolve = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }));
      const timingArms = capturedReplay
        ? (relaxCompare ? compareArms : ['baseline'])
        : (relaxCompare ? compareArms : ['pair', 'single']);
      const timingsByControl = Object.fromEntries(frameControls.map(c => [
        c.id, Object.fromEntries(timingArms.map(arm => [arm, []])),
      ]));
      const captures = {};
      const traceCountStats = (diagnosticCounts || ((safeStep || adaptiveOverrelax || pointParentElision) && !capturedReplay))
        ? Object.fromEntries(frameControls.map(c => [
          c.id, Object.fromEntries((relaxCompare ? compareArms : ['pair', 'single']).map(arm => [arm, null])),
        ])) : null;
      const limiterCountStats = (diagnosticLimiter || ((safeStep || adaptiveOverrelax || pointParentElision) && !capturedReplay))
        ? Object.fromEntries(frameControls.map(c => [
          c.id, Object.fromEntries((relaxCompare ? compareArms : ['pair', 'single']).map(arm => [arm, null])),
        ])) : null;
      const requestedCapturedReplicates = Number(process.env.AIR_ROCKET_REPLAY_REPLICATES ?? REPLICATE_COUNT);
      const repeatedCapture = capturedReplay && (adaptiveOverrelax || pointParentElision);
      if (repeatedCapture && (!Number.isInteger(requestedCapturedReplicates)
        || requestedCapturedReplicates < 4 || requestedCapturedReplicates > 32)) {
        throw RangeError('AIR_ROCKET_REPLAY_REPLICATES must be an integer from 4 to 32');
      }
      const replicateCount = capturedReplay
        ? (repeatedCapture ? requestedCapturedReplicates : 1)
        : REPLICATE_COUNT;
      for (const control of frameControls) {
        if (capturedReplay) {
          const uni = Float32Array.from(capture.uniform);
          uni[46] = control.enableAtmosphere;
          writeCaptureUniforms(device, uniform, uni);
          seedCapturedReplayTargets(device, textures, capture, control, poison);
        } else {
          frame.enableAtmosphere = control.enableAtmosphere;
          writeFrameUniforms(root, device, uniform, view, frame);
          seedTargets(device, contract, textures, control, poison);
        }
        for (let replicate = 0; replicate < replicateCount; replicate++) {
          const arms = capturedReplay
            ? (relaxCompare ? [...compareArms] : ['baseline'])
            : (relaxCompare
              ? (replicate % 2 === 0 ? [...compareArms] : [...compareArms].reverse())
              : (replicate % 2 === 0 ? ['pair', 'single'] : ['single', 'pair']));
          for (const arm of arms) {
            const relief = (relaxCompare || capturedReplay) ? context.relief.pair
              : (arm === 'pair' ? context.relief.pair : context.relief.single);
            sceneOwner.uploadGlobalRelief(relief.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(relief.pointFrames(reliefFrame));
            const pipeline = (relaxCompare || capturedReplay)
              ? relaxCompareCandidatePipeline(arm, {
                pairPipeline, pairSafeStepPipeline, pairAdaptivePipeline, pairPointParentPipeline,
                safeStep, adaptiveOverrelax, pointParentElision,
              })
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
            pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
            pass.end();
            real.resolveQuerySet(query, 0, 2, resolve, 0);
            const timing = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
            real.copyBufferToBuffer(resolve, 0, timing, 0, 16);
            const read = own(device.createBuffer({ size: readRowBytes * texH, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
            real.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: readRowBytes }, [texW, texH]);
            device.queue.submit([real.finish()]);
            await timing.mapAsync(GPUMapMode.READ);
            const tbuf = Buffer.from(timing.getMappedRange().slice(0));
            timing.unmap();
            const ms = Number(tbuf.readBigUInt64LE(8) - tbuf.readBigUInt64LE(0)) / 1e6;
            assert.ok(Number.isFinite(ms) && ms >= 0);
            timingsByControl[control.id][arm].push(ms);
            await read.mapAsync(GPUMapMode.READ);
            const raw = readTight(read);
            read.unmap();
            const readLayout = capturedReplay
              ? { width: texW, height: texH, capturedReplay: true }
              : undefined;
            const stats = summarizeReadback(raw, control, readLayout);
            assert.ok(stats.active > 0, `${control.id}/${arm} active pixels`);
            if (replicate === replicateCount - 1) {
              const key = captureArtifactKey(control.id, arm);
              captures[key] = raw;
              await save(key + '.bin', raw);
              await save(key + '-stats.json', JSON.stringify(stats));
            }
          }
        }
      }
      if (relaxCompare && !capturedReplay) {
        const horizonControl = FRAME_CONTROLS.find(c => c.id === 'resolved-on');
        assert.ok(horizonControl);
        frame.enableAtmosphere = horizonControl.enableAtmosphere;
        frame.sunDir = { ...SAFE_STEP_NEAR_HORIZON_SUN_DIR };
        writeFrameUniforms(root, device, uniform, view, frame);
        seedTargets(device, contract, textures, horizonControl, poison);
        for (const arm of compareArms) {
          sceneOwner.uploadGlobalRelief(context.relief.pair.gpuPacket(R, reliefFrame));
          sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));
          const pipeline = relaxCompareCandidatePipeline(arm, {
            pairPipeline, pairSafeStepPipeline, pairAdaptivePipeline, pairPointParentPipeline,
            safeStep, adaptiveOverrelax, pointParentElision,
          });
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
            pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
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
            pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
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
              pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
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
      if (adaptiveOverrelax && adaptiveTracePipelines && adaptiveLimiterPipelines) {
        for (const control of FRAME_CONTROLS) {
          frame.enableAtmosphere = control.enableAtmosphere;
          writeFrameUniforms(root, device, uniform, view, frame);
          seedTargets(device, contract, textures, control, poison);
          for (const arm of ADAPTIVE_OVERRELAX_ARMS) {
            sceneOwner.uploadGlobalRelief(context.relief.pair.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));
            for (const [kind, pipelines, summarize] of [
              ['trace-counts', adaptiveTracePipelines, summarizeDiagnosticReadback],
              ['limiter-counts', adaptiveLimiterPipelines, summarizeDiagnosticLimiterReadback],
            ]) {
              const encoder = device.createCommandEncoder({ label: `adaptive-diag/${kind}/${control.id}/${arm}` });
              const pass = encoder.beginComputePass({ label: `${kind}/${control.id}/${arm}` });
              pass.setPipeline(pipelines[arm]);
              pass.setBindGroup(0, sceneGroupStatic);
              pass.setBindGroup(1, targets);
              pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
              pass.end();
              const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
              encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
              device.queue.submit([encoder.finish()]);
              await read.mapAsync(GPUMapMode.READ);
              const raw = Buffer.from(read.getMappedRange().slice(0));
              read.unmap();
              const stats = summarize(raw, control);
              const key = adaptiveOverrelaxDiagnosticCaptureArtifactKey(control.id, arm, kind);
              if (kind === 'trace-counts') traceCountStats[control.id][arm] = stats;
              else limiterCountStats[control.id][arm] = stats;
              await save(key + '.bin', raw);
              await save(key + '-stats.json', JSON.stringify(stats));
            }
          }
        }
        const baselineLimiter = limiterCountStats['resolved-on'].baseline;
        assert.ok(baselineLimiter?.queryTotal > 0 && baselineLimiter.stepPartitionTotal > 0, 'adaptive baseline limiter telemetry missing');
        const candidateLimiter = limiterCountStats['resolved-on']['adaptive-overrelax'];
        assert.ok(candidateLimiter?.queryTotal > 0, 'adaptive candidate limiter telemetry missing');
        assert.equal(baselineLimiter.queryTotal, candidateLimiter.queryTotal, 'adaptive arms must share query total');
      }
      if (pointParentElision && pointParentTracePipelines && pointParentLimiterPipelines) {
        for (const control of FRAME_CONTROLS) {
          frame.enableAtmosphere = control.enableAtmosphere;
          writeFrameUniforms(root, device, uniform, view, frame);
          seedTargets(device, contract, textures, control, poison);
          for (const arm of POINT_PARENT_ELISION_ARMS) {
            sceneOwner.uploadGlobalRelief(context.relief.pair.gpuPacket(R, reliefFrame));
            sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));
            for (const [kind, pipelines, summarize] of [
              ['trace-counts', pointParentTracePipelines, summarizeDiagnosticReadback],
              ['limiter-counts', pointParentLimiterPipelines, summarizeDiagnosticLimiterReadback],
            ]) {
              const encoder = device.createCommandEncoder({ label: `point-parent-diag/${kind}/${control.id}/${arm}` });
              const pass = encoder.beginComputePass({ label: `${kind}/${control.id}/${arm}` });
              pass.setPipeline(pipelines[arm]);
              pass.setBindGroup(0, sceneGroupStatic);
              pass.setBindGroup(1, targets);
              pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
              pass.end();
              const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
              encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
              device.queue.submit([encoder.finish()]);
              await read.mapAsync(GPUMapMode.READ);
              const raw = Buffer.from(read.getMappedRange().slice(0));
              read.unmap();
              const stats = summarize(raw, control);
              const key = pointParentElisionDiagnosticCaptureArtifactKey(control.id, arm, kind);
              if (kind === 'trace-counts') traceCountStats[control.id][arm] = stats;
              else limiterCountStats[control.id][arm] = stats;
              await save(key + '.bin', raw);
              await save(key + '-stats.json', JSON.stringify(stats));
            }
          }
        }
        const baselineLimiter = limiterCountStats['resolved-on'].baseline;
        assert.ok(baselineLimiter?.queryTotal > 0 && baselineLimiter.stepPartitionTotal > 0, 'point-parent baseline limiter telemetry missing');
        const candidateLimiter = limiterCountStats['resolved-on']['point-parent-elision'];
        assert.ok(candidateLimiter?.queryTotal > 0, 'point-parent candidate limiter telemetry missing');
        assert.equal(baselineLimiter.queryTotal, candidateLimiter.queryTotal, 'point-parent arms must share query total');
      }
      let capturedReplayLimiterStats = null;
      if (relaxCompare && capturedReplay) {
        const baselineLimiterCode = instrumentAtmosphereLimiterCounts(pairExecCode, range, { capturedSlot: true });
        const candidateLimiterCode = pointParentElision
          ? instrumentAtmosphereLimiterCounts(pairPointParentCode, range, { capturedSlot: true })
          : (safeStep
            ? instrumentAtmosphereLimiterCounts(pairSafeStepCode, range, { capturedSlot: true })
            : instrumentAtmosphereLimiterCounts(pairAdaptiveCode, range, { capturedSlot: true }));
        const baselineLimiterPipeline = await compile(baselineLimiterCode, 'captured-replay-baseline-limiter');
        const candidateLimiterPipeline = await compile(
          candidateLimiterCode,
          pointParentElision ? 'captured-replay-point-parent-limiter'
            : (safeStep ? 'captured-replay-safe-step-limiter' : 'captured-replay-adaptive-limiter'),
        );
        const control = frameControls.find(c => c.id === 'resolved-on');
        assert.ok(control);
        const uni = Float32Array.from(capture.uniform);
        writeCaptureUniforms(device, uniform, uni);
        seedCapturedReplayTargets(device, textures, capture, control, poison);
        sceneOwner.uploadGlobalRelief(context.relief.pair.gpuPacket(R, reliefFrame));
        sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));
        capturedReplayLimiterStats = {};
        const capturedCandidateArm = relaxCompareCandidateArm({ safeStep, adaptiveOverrelax, pointParentElision });
        for (const [arm, pipeline] of [['baseline', baselineLimiterPipeline], [capturedCandidateArm, candidateLimiterPipeline]]) {
          const encoder = device.createCommandEncoder({ label: `captured-replay-limiter/${arm}` });
          const pass = encoder.beginComputePass({ label: `limiter/${arm}` });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, sceneGroupStatic);
          pass.setBindGroup(1, targets);
          pass.dispatchWorkgroups(Math.ceil(viewW / 8), Math.ceil(viewH / 8));
          pass.end();
          const read = own(device.createBuffer({ size: readRowBytes * texH, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          encoder.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: readRowBytes }, [texW, texH]);
          device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);
          const raw = readTight(read);
          read.unmap();
          capturedReplayLimiterStats[arm] = summarizeDiagnosticLimiterReadback(raw, control,
            { width: texW, height: texH, capturedReplay: true });
        }
        assert.ok(capturedReplayLimiterStats.baseline?.queryTotal > 0, 'captured replay limiter baseline missing');
        assert.equal(capturedReplayLimiterStats.baseline.queryTotal,
          capturedReplayLimiterStats[capturedCandidateArm].queryTotal, 'captured replay arms share query total');
      }
      const captureArms = capturedReplay
        ? (relaxCompare ? compareArms : ['baseline'])
        : (relaxCompare ? compareArms : ['pair', 'single']);
      for (const control of frameControls) {
        for (const arm of captureArms) {
          assert.ok(captures[captureArtifactKey(control.id, arm)], `missing capture ${control.id}/${arm}`);
        }
      }
      let pairSingleDiff = 0, maxHalfDelta = 0, safeStepRgbDrift = null, horizonSafeStepRgbDrift = null;
      let safeStepRejected = false, safeStepHorizonRejected = false;
      let adaptiveOverrelaxRgbDrift = null, horizonAdaptiveOverrelaxRgbDrift = null;
      let adaptiveOverrelaxHdrRejected = false, adaptiveOverrelaxHorizonHdrRejected = false;
      let adaptiveOverrelaxStepsRejected = false;
      let pointParentElisionRgbDrift = null, horizonPointParentElisionRgbDrift = null;
      let pointParentElisionRejected = false, pointParentElisionHorizonRejected = false;
      const driftLayout = capturedReplay ? { width: texW, height: texH, capturedReplay: true } : undefined;
      if (relaxCompare) {
        const candidateArm = relaxCompareCandidateArm({ safeStep, adaptiveOverrelax, pointParentElision });
        const baselineRef = captures[captureArtifactKey('resolved-on', 'baseline')];
        const candidateRef = captures[captureArtifactKey('resolved-on', candidateArm)];
        assert.ok(baselineRef && candidateRef);
        const rgbDrift = countActiveRgbHalfDrift(baselineRef, candidateRef, driftLayout);
        if (safeStep) {
          safeStepRgbDrift = rgbDrift;
          if (safeStepRgbDrift.driftChannels > 0) safeStepRejected = true;
        } else if (pointParentElision) {
          pointParentElisionRgbDrift = rgbDrift;
          if (pointParentElisionRgbDrift.driftChannels > 0) pointParentElisionRejected = true;
        } else {
          adaptiveOverrelaxRgbDrift = rgbDrift;
          if (adaptiveOverrelaxRgbDrift.driftChannels > 0) adaptiveOverrelaxHdrRejected = true;
        }
        if (!capturedReplay) {
          const horizonBase = captures[captureArtifactKey(SAFE_STEP_HORIZON_CONTROL_ID, 'baseline')];
          const horizonCand = captures[captureArtifactKey(SAFE_STEP_HORIZON_CONTROL_ID, candidateArm)];
          assert.ok(horizonBase && horizonCand);
          const horizonDrift = countActiveRgbHalfDrift(horizonBase, horizonCand);
          if (safeStep) {
            horizonSafeStepRgbDrift = horizonDrift;
            if (horizonSafeStepRgbDrift.driftChannels > 0) safeStepHorizonRejected = true;
            maxHalfDelta = Math.max(safeStepRgbDrift.maxHalfDelta, horizonSafeStepRgbDrift.maxHalfDelta);
          } else if (pointParentElision) {
            horizonPointParentElisionRgbDrift = horizonDrift;
            if (horizonPointParentElisionRgbDrift.driftChannels > 0) pointParentElisionHorizonRejected = true;
            maxHalfDelta = Math.max(pointParentElisionRgbDrift.maxHalfDelta, horizonPointParentElisionRgbDrift.maxHalfDelta);
          } else {
            horizonAdaptiveOverrelaxRgbDrift = horizonDrift;
            if (horizonAdaptiveOverrelaxRgbDrift.driftChannels > 0) adaptiveOverrelaxHorizonHdrRejected = true;
            maxHalfDelta = Math.max(adaptiveOverrelaxRgbDrift.maxHalfDelta, horizonAdaptiveOverrelaxRgbDrift.maxHalfDelta);
          }
        } else {
          maxHalfDelta = rgbDrift.maxHalfDelta;
        }
        if (adaptiveOverrelax && capturedReplay && capturedReplayLimiterStats) {
          const baseSteps = capturedReplayLimiterStats.baseline.rateStepTotal;
          const candSteps = capturedReplayLimiterStats['adaptive-overrelax'].rateStepTotal;
          if (candSteps > baseSteps) adaptiveOverrelaxStepsRejected = true;
        }
      } else {
        const ref = captures[captureArtifactKey('resolved-on', 'pair')];
        const cand = captures[captureArtifactKey('resolved-on', 'single')];
        assert.ok(ref && cand);
        const drift = countActiveRgbHalfDrift(ref, cand);
        pairSingleDiff = drift.driftChannels;
        maxHalfDelta = drift.maxHalfDelta;
      }
      const primaryArm = capturedReplay ? 'baseline' : (relaxCompare ? 'baseline' : 'pair');
      const off = captures[captureArtifactKey('resolved-off', primaryArm)];
      const on = captures[captureArtifactKey('resolved-on', primaryArm)];
      let enabledChanged = 0;
      const byteSpan = texW * texH * 8;
      for (let i = 0; i < byteSpan; i += 2) if (off[i] !== on[i] || off[i + 1] !== on[i + 1]) enabledChanged++;
      assert.ok(enabledChanged > 0, 'atmosphere enable control must change output');
      let missEnabledChanged = 0, missResolvedDiff = 0;
      if (!capturedReplay) {
        const missOn = captures[captureArtifactKey('miss-on', primaryArm)];
        const missOff = captures[captureArtifactKey('miss-off', primaryArm)];
        for (let i = 0; i < W * H * 8; i += 2) if (missOff[i] !== missOn[i] || missOff[i + 1] !== missOn[i + 1]) missEnabledChanged++;
        assert.equal(missEnabledChanged, 0, 'resolved-only atmosphere must not change miss pixels');
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x, onPx = isActivePixel(x, y, i);
          if (!onPx) continue;
          if (!missOn.subarray(i * 8, i * 8 + 6).equals(on.subarray(i * 8, i * 8 + 6))) missResolvedDiff++;
        }
        assert.ok(missResolvedDiff > 0, 'miss vs resolved surface discriminator must change active pixels');
      }
      const median = a => {
        const s = a.slice().sort((x, y) => x - y);
        return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2;
      };
      const timingMs = Object.fromEntries(frameControls.map(c => {
        const t = timingsByControl[c.id];
        const warmArms = Object.fromEntries(timingArms.map(arm => {
          const samples = t[arm];
          const warm = Math.min(2, Math.max(0, samples.length - 2));
          return [arm, { median: median(samples.slice(warm)), samples: samples.length, warmupDiscarded: warm, rawMs: samples }];
        }));
        return [c.id, warmArms];
      }));
      assert.equal(await device.popErrorScope(), null);
      scoped = false;
      assert.deepEqual(errors, []);
      const priorPairLimiter = relaxCompare ? limiterCountStats?.['resolved-on']?.baseline : null;
      const adaptiveHdrRejected = adaptiveOverrelaxHdrRejected || adaptiveOverrelaxHorizonHdrRejected;
      const pointParentHdrRejected = pointParentElisionRejected || pointParentElisionHorizonRejected;
      result = {
        executionPassed: true, harnessRevision: HARNESS_REVISION, adapter: adapter.info.description,
        width: texW, height: texH, viewWidth: viewW, viewHeight: viewH,
        eyeOffset: capturedReplay ? 0 : EYE_OFFSET,
        preflight, compileMs, pairSingleDiff, maxHalfDelta, enabledChanged, missEnabledChanged, missResolvedDiff,
        cameraHeight, timingMs,
        controls: frameControls.map(c => c.id), errors,
        diagnosticCounts, traceCountStats, diagnosticLimiter, limiterCountStats, safeStep, adaptiveOverrelax,
        pointParentElision,
        capturedReplay, capturedReplaySafeStep, capturedReplayAdaptive, capturedReplayPointParent,
        captureSerial: capture?.serial ?? null,
        capturePayloadSha256: capture?.payloadSha256 ?? null, replayRayValidation,
        capturedReplayLimiterStats,
        capturedReplayAccepted: false, capturedReplayAdaptiveAccepted: false,
        safeStepRgbDrift, horizonSafeStepRgbDrift, safeStepRejected, safeStepHorizonRejected,
        adaptiveOverrelaxRgbDrift, horizonAdaptiveOverrelaxRgbDrift,
        adaptiveOverrelaxHdrRejected: adaptiveOverrelax ? adaptiveHdrRejected : null,
        adaptiveOverrelaxStepsRejected: adaptiveOverrelax ? adaptiveOverrelaxStepsRejected : null,
        adaptiveOverrelaxHorizonControlId: adaptiveOverrelax && !capturedReplay ? SAFE_STEP_HORIZON_CONTROL_ID : null,
        safeStepHorizonControlId: safeStep && !capturedReplay ? SAFE_STEP_HORIZON_CONTROL_ID : null,
        pointParentElisionHorizonControlId: pointParentElision && !capturedReplay ? SAFE_STEP_HORIZON_CONTROL_ID : null,
        pointParentElisionRgbDrift, horizonPointParentElisionRgbDrift,
        pointParentElisionRejected: pointParentElision ? pointParentHdrRejected : null,
        priorPairLimiterObservation: safeStep ? { retries: 15440, rateLimitedSteps: 30880, zCapSteps: 0 } : null,
        adaptiveOverrelaxObservedSynthetic: adaptiveOverrelax && !capturedReplay
          ? ADAPTIVE_OVERRELAX_OBSERVED_SYNTHETIC : null,
        adaptiveOverrelaxObservedCaptured: adaptiveOverrelax && capturedReplay
          ? ADAPTIVE_OVERRELAX_OBSERVED_CAPTURED : null,
        observedBaselineLimiter: priorPairLimiter ? {
          retryTotal: priorPairLimiter.retryTotal,
          stepPartitionTotal: priorPairLimiter.stepPartitionTotal,
          zStepTotal: priorPairLimiter.zStepTotal,
          rateStepTotal: priorPairLimiter.rateStepTotal,
          capTraceTotal: traceCountStats?.['resolved-on']?.baseline?.capTotal ?? null,
        } : null,
        observedAdaptiveLimiter: adaptiveOverrelax ? {
          synthetic: !capturedReplay ? limiterCountStats?.['resolved-on']?.['adaptive-overrelax'] ?? null : null,
          captured: capturedReplay ? capturedReplayLimiterStats?.['adaptive-overrelax'] ?? null : null,
        } : null,
        observedPointParentLimiter: pointParentElision ? {
          synthetic: !capturedReplay ? limiterCountStats?.['resolved-on']?.['point-parent-elision'] ?? null : null,
          captured: capturedReplay ? capturedReplayLimiterStats?.['point-parent-elision'] ?? null : null,
        } : null,
        capturedReplayTimingReplicates: repeatedCapture ? replicateCount : null,
        baselineShaderSha256: { pair: pairBaselineSha, single: singleBaselineSha },
        ordinaryAccepted: false, performanceAccepted: false, visualAccepted: false,
        traceCountsAccepted: false, limiterCountsAccepted: false,
        safeStepAccepted: safeStep && !safeStepRejected && !safeStepHorizonRejected,
        adaptiveOverrelaxAccepted: adaptiveOverrelax
          && !adaptiveHdrRejected && !adaptiveOverrelaxStepsRejected,
        pointParentElisionAccepted: pointParentElision && !pointParentHdrRejected,
      };
      if (safeStep && (safeStepRejected || safeStepHorizonRejected)) {
        result.safeStepRejectLabel = 'safe-step-overrelax-ablation-rgb-drift';
      }
      if (pointParentElision && pointParentHdrRejected) {
        result.pointParentElisionRejectLabel = 'schema4-field-elision-rgb-drift';
      }
      if (adaptiveOverrelax && adaptiveHdrRejected) {
        result.adaptiveOverrelaxRejectLabel = 'adaptive-overrelax-hdr-drift';
      } else if (adaptiveOverrelax && adaptiveOverrelaxStepsRejected) {
        result.adaptiveOverrelaxRejectLabel = 'adaptive-overrelax-captured-steps-regression';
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
    diagnosticLimiter: r.diagnosticLimiter, safeStep: r.safeStep, adaptiveOverrelax: r.adaptiveOverrelax,
    pointParentElision: r.pointParentElision,
    capturedReplay: r.capturedReplay, captureSerial: r.captureSerial, replayRayValidation: r.replayRayValidation,
    capturedReplayLimiterStats: r.capturedReplayLimiterStats,
    pairSingleDiff: r.pairSingleDiff,
    safeStepRgbDrift: r.safeStepRgbDrift, horizonSafeStepRgbDrift: r.horizonSafeStepRgbDrift,
    safeStepRejected: r.safeStepRejected, safeStepAccepted: r.safeStepAccepted,
    adaptiveOverrelaxRgbDrift: r.adaptiveOverrelaxRgbDrift,
    adaptiveOverrelaxHdrRejected: r.adaptiveOverrelaxHdrRejected,
    adaptiveOverrelaxStepsRejected: r.adaptiveOverrelaxStepsRejected,
    adaptiveOverrelaxAccepted: r.adaptiveOverrelaxAccepted,
    pointParentElisionRgbDrift: r.pointParentElisionRgbDrift,
    pointParentElisionRejected: r.pointParentElisionRejected,
    pointParentElisionAccepted: r.pointParentElisionAccepted,
    maxHalfDelta: r.maxHalfDelta, timingMs: r.timingMs, compileMs: r.compileMs,
    traceCountStats: r.traceCountStats, limiterCountStats: r.limiterCountStats,
    observedBaselineLimiter: r.observedBaselineLimiter, observedAdaptiveLimiter: r.observedAdaptiveLimiter,
  }))).catch(e => { console.error(e); process.exitCode = 1; });
}
