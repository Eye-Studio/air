/**
 * Offline opt-in source witness for live ordinary dry Rocket single-point-v3
 * Direct LOCAL (directLighting / directMain). Not archived Specular/pair.
 * Source-only: no GPU, host bank, defaults, settings, ABI/binding changes, or
 * repo-local artifact writes.
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

export const SCOPE =
  'source-only; not GPU pipeline, image, FPS, host bank, default activation, or Naga≠visual';
export const PASS_ID = 'directLighting';
export const STAGE_FILE = 'direct-lighting.wgsl';
export const ENTRY_POINT = 'directMain';
export const RELIEF_CAPABILITY = 'single-point-v3';
export const METHOD3_VARIANT = 'analytic/analytic';
export const DEFAULT_METHOD = 3;

/** Ordinary dry Rocket Direct LOCAL demand verified from main browser wiring. */
export const ORDINARY_DRY_ROCKET_DIRECT = Object.freeze({
  maxSpheres: 32,
  worldGeometry: true,
  orbitalGeometry: true,
  globalRelief: true,
  primaryWater: false,
  lineLighting: true,
  glassSkyStage: false,
  cooperativeAtmosphere: false,
  cloudTransport: false,
  proPrimarySkyMiss: true,
  reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true,
  reliefSourceCapability: RELIEF_CAPABILITY,
  globalSupportStep: true,
  pointSampleFusion: true,
});

/**
 * Exact native profile that disables both line lighting and water (not Rocket).
 * Verified from native/tools/assemble-shaders.mjs NATIVE_PROFILES world-dry.
 */
export const MAIN_NO_LINE_WATER_PROFILE = Object.freeze({
  id: 'world-dry',
  primaryWater: false,
  lineLighting: false,
});

/** Historical combined-method P95 failures retained; not waived by source witness. */
export const RETAINED_COMBINED_METHOD_P95_FAILURES = Object.freeze([
  'local-shadow-one-rhi-2026-11-11: method3 pose1 P95 +9.375% FAIL (not waived)',
  'local-shadow-one-rhi-2026-11-11: hard0 pose0 P95 +13.5135% FAIL (not waived)',
  'local-shadow-full-rhi / all-methods: hard/sampled P95 FAILs retained; no default promotion on source alone',
]);

export const OPEN_RUNTIME_GATES = Object.freeze([
  'owned Direct LOCAL GPU compile of specialized candidate',
  'Rocket dry Direct image/HDR witnesses',
  'same-RHI ABBAAB median and P95 ≤1.05',
  'native parity',
  'browser FPS / ordinary startup',
  'wet / Specular LOCAL (out of scope here)',
]);

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Classify FrameUBO flags0.z with Math.fround (hard/sampled/analytic buckets). */
export function classifyLocalShadowMethod(method) {
  if (typeof method !== 'number' || !Number.isFinite(method) || method < 0 || method > 3) {
    throw new Error('Local shadow method requires a finite number in [0, 3]');
  }
  const value = Math.fround(method);
  const headlamp = value < 0.5 ? 'hard' : value < 2.5 ? 'sampled4' : 'analytic';
  const line = value > 2.5 ? 'analytic' : value > 1.5 ? 'sampled3' : 'single';
  return Object.freeze({ headlamp, line, key: `${headlamp}/${line}`, methodF32: value });
}

/**
 * Explicit admission gate: method must be exact f32 3 and variant must match
 * classify.key. Callers must set admitted:true; silent defaults are rejected.
 */
export function assertExplicitMethod3Admission({ method, variant, admitted } = {}) {
  if (admitted !== true) {
    throw new Error('Method3 specialization requires explicit admitted:true (opt-in source witness)');
  }
  if (typeof method !== 'number' || !Number.isFinite(method)
      || Math.fround(method) !== Math.fround(3) || method !== 3) {
    throw new Error('Exact method=3 required; hard/sampled/near-3 stay generic');
  }
  const choice = classifyLocalShadowMethod(method);
  if (typeof variant !== 'string' || variant !== METHOD3_VARIANT || variant !== choice.key) {
    throw new Error(`Exact variant ${METHOD3_VARIANT} required (got ${variant})`);
  }
  return choice;
}

/**
 * Verify live main expressions for Rocket line/water and the named no-line/water
 * native profile. Does not invent host defaults.
 */
export function verifyMainRocketLineWaterOptions({
  appPath = resolve(ROOT, 'env/browser/app.js'),
  assemblePath = resolve(ROOT, 'native/tools/assemble-shaders.mjs'),
} = {}) {
  const app = readFileSync(appPath, 'utf8');
  const assemble = readFileSync(assemblePath, 'utf8');
  const rocketLine = /lineLighting:\s*rocketMission\s*\|\|/.test(app);
  const primaryWater = /primaryWater:\s*waterBodies\.length\s*>\s*0\s*\|\|\s*forcePrimaryTransmission/.test(app);
  const ordinaryAdaptive = /ordinaryAdaptive:\s*ACTIVE_SCENE\s*===\s*'earth'\s*&&\s*waterBodies\.length\s*===\s*0/.test(app);
  const worldDry = /id:\s*'world-dry'[\s\S]*?primaryWater:\s*false[\s\S]*?lineLighting:\s*false/.test(assemble);
  if (!rocketLine || !primaryWater || !ordinaryAdaptive || !worldDry) {
    throw new Error('Main Rocket/line/water profile expressions drifted');
  }
  return Object.freeze({
    label: SCOPE,
    rocket: Object.freeze({
      // rocketMission forces lineLighting; dry pad has no waterBodies.
      lineLighting: true,
      primaryWater: false,
      reliefPreference: 'ordinaryAdaptive earth dry → single-point-v3 when packet admits',
      expressions: Object.freeze({
        lineLighting: 'rocketMission || sceneObjects.some(object => object.type === \'lineLight\')',
        primaryWater: 'waterBodies.length > 0 || forcePrimaryTransmission',
      }),
    }),
    noLineWaterNativeProfile: MAIN_NO_LINE_WATER_PROFILE,
    note: 'Rocket is NOT world-dry: exhaust keeps lineLighting true; dry means primaryWater false only',
  });
}

/** Syntactic call-site expansion; not compile cost or GPU work. */
export function inspectWgslCallPressure(source, selector, entryPoint = ENTRY_POINT) {
  if (typeof source !== 'string' || typeof selector?.maskStageComments !== 'function'
      || typeof selector?.functionRange !== 'function') {
    throw TypeError('WGSL source and selector required');
  }
  const masked = selector.maskStageComments(source);
  const functions = new Map();
  for (const match of masked.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
    const name = match[1];
    if (functions.has(name)) throw Error(`Duplicate function: ${name}`);
    const range = selector.functionRange(source, name);
    const body = masked.slice(range.start, range.end);
    const open = body.indexOf('{');
    functions.set(name, { name, sourceChars: range.end - range.start,
      body: body.slice(open + 1, -1), calls: new Map() });
  }
  if (!functions.has(entryPoint)) throw Error(`Missing entry point: ${entryPoint}`);
  for (const fn of functions.values()) {
    for (const call of fn.body.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
      if (functions.has(call[1])) fn.calls.set(call[1], (fn.calls.get(call[1]) ?? 0) + 1);
    }
  }
  const ordered = [], visiting = new Set(), visited = new Set();
  function visit(name) {
    if (visiting.has(name)) throw Error(`Recursive call graph: ${name}`);
    if (visited.has(name)) return;
    visiting.add(name);
    for (const child of functions.get(name).calls.keys()) visit(child);
    visiting.delete(name); visited.add(name); ordered.push(name);
  }
  visit(entryPoint);
  const counts = new Map([[entryPoint, 1n]]);
  for (const name of ordered.toReversed()) {
    for (const [child, sites] of functions.get(name).calls) {
      counts.set(child, (counts.get(child) ?? 0n) + counts.get(name) * BigInt(sites));
    }
  }
  const rows = ordered.map((name) => {
    const fn = functions.get(name);
    const copies = counts.get(name);
    return {
      name,
      sourceChars: fn.sourceChars,
      staticCopies: copies.toString(),
      expandedSourceChars: (copies * BigInt(fn.sourceChars)).toString(),
    };
  }).sort((a, b) => {
    const x = BigInt(a.expandedSourceChars), y = BigInt(b.expandedSourceChars);
    return x === y ? a.name.localeCompare(b.name) : (x > y ? -1 : 1);
  });
  return Object.freeze({
    entryPoint,
    sourceChars: source.length,
    reachableFunctions: rows.length,
    expandedSourceChars: rows.reduce((n, row) => n + BigInt(row.expandedSourceChars), 0n).toString(),
    note: 'Syntactic staticCopies only; not compile cost, Naga success, or GPU work',
    rows: Object.freeze(rows),
    wrapX: rows.find((row) => row.name === 'globalReliefWrapX')?.staticCopies ?? null,
  });
}

function block(text, guard, mask) {
  const syntax = mask(text);
  const start = syntax.indexOf(guard);
  if (start < 0 || syntax.indexOf(guard, start + 1) >= 0) {
    throw new Error(`Local shadow guard drift: ${guard}`);
  }
  const open = start + guard.length - 1;
  if (syntax[open] !== '{') throw new Error('Local shadow block drift');
  let depth = 1, end = open + 1;
  for (; end < syntax.length && depth; end++) {
    if (syntax[end] === '{') depth++;
    if (syntax[end] === '}') depth--;
  }
  if (depth) throw new Error('Unclosed local shadow block');
  return { start, end, body: text.slice(open + 1, end - 1) };
}

function foldHeadlamp(text, choice, mask) {
  const hard = block(text, 'if (u.flags0.z < 0.5) {', mask);
  const sampled = block(text, 'if (u.flags0.z < 2.5) {', mask);
  if (hard.end > sampled.start || text.slice(hard.end, sampled.start).trim()) {
    throw new Error('Local shadow headlamp branch drift');
  }
  const analytic = text.slice(sampled.end, text.lastIndexOf('}'));
  const selected = choice.headlamp === 'hard' ? hard.body
    : choice.headlamp === 'sampled4' ? sampled.body : analytic;
  return text.slice(0, hard.start) + '{' + selected + '\n  }\n}';
}

function foldLine(text, choice, mask) {
  const outer = block(text, 'if (allowShadows > 0.5 && u.flags0.y >= 0.5) {', mask);
  const analytic = block(text, 'if (u.flags0.z > 2.5) {', mask);
  const sampled = block(text, 'if (u.flags0.z > 1.5) {', mask);
  const single = block(text, 'else {', mask);
  if (text.slice(analytic.end, sampled.start).trim() !== 'else'
      || text.slice(sampled.end, single.start).trim()
      || text.slice(outer.start + 'if (allowShadows > 0.5 && u.flags0.y >= 0.5) {'.length, analytic.start).trim()
      || text.slice(single.end, outer.end - 1).trim()) {
    throw new Error('Local shadow line branch drift');
  }
  const selected = choice.line === 'analytic' ? analytic.body
    : choice.line === 'sampled3' ? sampled.body : single.body;
  return text.slice(0, analytic.start) + '{' + selected + '\n    }' + text.slice(single.end);
}

function removeDeadLocalGround(source, selector) {
  const { functionRange, maskStageComments } = selector;
  if (!/\bfn\s+shadeLocalInternal\s*\(/.test(maskStageComments(source))) return source;
  const range = functionRange(source, 'shadeLocalInternal');
  const syntax = maskStageComments(range.text);
  if (!/\b(?:groundSurface|heightAboveGravityBody)\b/.test(syntax)) return source;
  const dead = `  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
`;
  const at = syntax.indexOf(dead);
  if (at < 0 || syntax.indexOf(dead, at + 1) >= 0 || range.text.slice(at, at + dead.length) !== dead) {
    throw new Error('Local shadow dead groundSurface block drift');
  }
  const replacement = range.text.slice(0, at) + range.text.slice(at + dead.length);
  if (/\bgroundSurface\b/.test(maskStageComments(replacement))) {
    throw new Error('Local shadow groundSurface has live references');
  }
  return source.slice(0, range.start) + replacement + source.slice(range.end);
}

/**
 * Faithful method3 fold of selected headlamp/line arithmetic. Requires assembled
 * bodies to match live chunk factories; otherwise throws (caller may no-op).
 */
export function specializeDirectLocalMethod3(source, {
  method, variant, admitted, selector, ray, entryPoint = ENTRY_POINT,
} = {}) {
  const choice = assertExplicitMethod3Admission({ method, variant, admitted });
  if (typeof source !== 'string' || !selector?.functionRange || !selector?.maskStageComments
      || !selector?.selectStageModuleSource || typeof ray?.createRayShadowLocalWGSL !== 'function'
      || typeof ray?.createRayLineLightShadingWGSL !== 'function') {
    throw new Error('Specialize requires live Direct source, selector, and ray chunk factories');
  }
  selector.selectStageModuleSource(source, entryPoint);
  let output = source;
  let changed = false;
  const mask = selector.maskStageComments.bind(selector);
  for (const [name, factory, fold] of [
    ['headlampShadow', () => ray.createRayShadowLocalWGSL(), foldHeadlamp],
    ['lineLightIrradiance', () => ray.createRayLineLightShadingWGSL(true), foldLine],
  ]) {
    if (!new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(mask(output))) {
      throw new Error(`Missing ${name}; refusing incomplete Direct LOCAL specialize`);
    }
    const range = selector.functionRange(output, name);
    const canonical = selector.functionRange(factory(), name).text;
    if (range.text !== canonical) throw new Error(`Local shadow source/guard drift: ${name}`);
    const replacement = fold(range.text, choice, mask);
    output = output.slice(0, range.start) + replacement + output.slice(range.end);
    changed = true;
  }
  const cleaned = removeDeadLocalGround(output, selector);
  changed ||= cleaned !== output;
  output = cleaned;
  if (!changed) return { status: 'no-op', reason: 'Specialization erased nothing meaningful', source };
  const specialized = selector.selectStageModuleSource(output, entryPoint);
  if (specialized === source || sha256(specialized) === sha256(source)) {
    return { status: 'no-op', reason: 'Specialization erased nothing meaningful', source };
  }
  return { status: 'specialized', choice, source: specialized };
}

function summarizeSource(source, label) {
  const bytes = Buffer.byteLength(source, 'utf8');
  return Object.freeze({
    label,
    passId: PASS_ID,
    stageFile: STAGE_FILE,
    entryPoint: ENTRY_POINT,
    bytes,
    sha256: sha256(source),
  });
}

/** Assemble live Direct LOCAL lighting leaf for ordinary dry Rocket single-point-v3. */
export async function assembleOrdinaryDryRocketDirectLocal(demand = ORDINARY_DRY_ROCKET_DIRECT) {
  if (!demand || demand.primaryWater !== false) {
    throw new Error('Ordinary dry Rocket Direct requires primaryWater:false');
  }
  if (demand.lineLighting !== true) {
    throw new Error('Ordinary dry Rocket Direct requires lineLighting:true (rocketMission)');
  }
  if (demand.reliefSourceCapability !== RELIEF_CAPABILITY) {
    throw new Error(`Ordinary dry Rocket Direct witness requires ${RELIEF_CAPABILITY}`);
  }
  if (demand.cloudTransport !== false) {
    throw new Error('Ordinary dry Rocket Direct requires cloudTransport:false');
  }
  const { ray, manifest, window } = await loadRayTransport('direct');
  const graph = manifest.buildDirectTransportWGSL(ray, demand);
  const stages = Object.keys(graph.files);
  if (!stages.includes(STAGE_FILE) || graph.manifest?.entryPoint !== ENTRY_POINT) {
    throw new Error('Direct LOCAL assembly missing direct-lighting/directMain');
  }
  if (graph.manifest.primaryWater !== false) {
    throw new Error('Assembled Direct graph is not dry');
  }
  if (graph.manifest.bytesPerPixel !== 16) {
    throw new Error(`Unexpected Direct compact ABI bytesPerPixel=${graph.manifest.bytesPerPixel}`);
  }
  const source = graph.files[STAGE_FILE];
  if (!/\bfn\s+directMain\s*\(/.test(source) || !/\bfn\s+shadeLocalInternal\s*\(/.test(source)
      || !/\bfn\s+headlampShadow\s*\(/.test(source) || !/\bfn\s+lineLightIrradiance\s*\(/.test(source)) {
    throw new Error('Direct lighting leaf missing required local-shadow functions');
  }
  if (/\bblockedMask\b/.test(source) || /\bbytesPerPixel\s*=\s*(448|576)\b/.test(source)) {
    throw new Error('Assembled source looks like rejected query/batch leaf');
  }
  return Object.freeze({
    ray,
    manifest,
    window,
    graph,
    source,
    stages: Object.freeze(stages),
    activeProfiles: Object.freeze({
      passId: PASS_ID,
      entryPoint: ENTRY_POINT,
      reliefSourceCapability: demand.reliefSourceCapability,
      primaryWater: demand.primaryWater,
      lineLighting: demand.lineLighting,
      cloudTransport: demand.cloudTransport,
      bytesPerPixel: graph.manifest.bytesPerPixel,
      stageFiles: stages,
    }),
  });
}

/**
 * Build the offline source witness. Opt-in method3 only; returns no-op when
 * specialization cannot be faithful or erases nothing. Never writes artifacts.
 */
export async function buildRocketDirectMethod3SourceWitness({
  method = undefined,
  variant = undefined,
  admitted = undefined,
  demand = ORDINARY_DRY_ROCKET_DIRECT,
} = {}) {
  const mainOptions = verifyMainRocketLineWaterOptions();
  const assembled = await assembleOrdinaryDryRocketDirectLocal(demand);
  const selector = assembled.window.EngineWgslModuleSelector;
  const generic = summarizeSource(assembled.source, 'generic-live-direct-local');
  const genericPressure = inspectWgslCallPressure(assembled.source, selector, ENTRY_POINT);

  const base = {
    scope: SCOPE,
    label: 'source-only',
    mainOptions,
    activeProfiles: assembled.activeProfiles,
    demand: Object.freeze({ ...demand }),
    abi: Object.freeze({
      compactBytes: assembled.graph.manifest.bytesPerPixel,
      entryPoint: ENTRY_POINT,
      passId: PASS_ID,
      binding: 'unchanged Direct LOCAL',
      lightingMath: 'selected method3 bodies retained verbatim; unselected pruned only',
    }),
    generic: Object.freeze({ ...generic, callPressure: genericPressure }),
    retainedCombinedMethodP95Failures: RETAINED_COMBINED_METHOD_P95_FAILURES,
    openRuntimeGates: OPEN_RUNTIME_GATES,
    specializerPath: 'shaders/webgpu/local-shadow-method.js',
    specializerPresent: existsSync(resolve(ROOT, 'shaders/webgpu/local-shadow-method.js')),
    artifactsWritten: false,
  };

  let choice;
  try {
    choice = assertExplicitMethod3Admission({ method, variant, admitted });
  } catch (error) {
    return Object.freeze({
      ...base,
      status: 'no-op',
      reason: error.message,
      candidate: null,
      classify: null,
    });
  }

  let result;
  try {
    result = specializeDirectLocalMethod3(assembled.source, {
      method, variant, admitted, selector, ray: assembled.ray, entryPoint: ENTRY_POINT,
    });
  } catch (error) {
    return Object.freeze({
      ...base,
      status: 'no-op',
      reason: error.message,
      classify: choice,
      candidate: null,
    });
  }

  if (result.status === 'no-op') {
    return Object.freeze({
      ...base,
      status: 'no-op',
      reason: result.reason,
      classify: choice,
      candidate: null,
    });
  }

  const candidatePressure = inspectWgslCallPressure(result.source, selector, ENTRY_POINT);
  const candidate = summarizeSource(result.source, 'candidate-method3-direct-local');
  const erasedBytes = generic.bytes - candidate.bytes;
  if (erasedBytes <= 0) {
    return Object.freeze({
      ...base,
      status: 'no-op',
      reason: 'Specialization erased nothing meaningful',
      classify: choice,
      candidate: null,
    });
  }

  return Object.freeze({
    ...base,
    status: 'specialized',
    reason: null,
    classify: choice,
    candidate: Object.freeze({
      ...candidate,
      erasedBytes,
      callPressure: candidatePressure,
      specializedSource: result.source,
    }),
    callPressureDelta: Object.freeze({
      note: genericPressure.note,
      expandedSourceChars: Object.freeze({
        generic: genericPressure.expandedSourceChars,
        candidate: candidatePressure.expandedSourceChars,
      }),
      globalReliefWrapX: Object.freeze({
        generic: genericPressure.wrapX,
        candidate: candidatePressure.wrapX,
      }),
      reachableFunctions: Object.freeze({
        generic: genericPressure.reachableFunctions,
        candidate: candidatePressure.reachableFunctions,
      }),
    }),
  });
}

const executedAsCli = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (executedAsCli) {
  const admitted = process.argv.includes('--admit-method3');
  const report = await buildRocketDirectMethod3SourceWitness({
    method: admitted ? 3 : undefined,
    variant: admitted ? METHOD3_VARIANT : undefined,
    admitted: admitted || undefined,
  });
  const printable = { ...report };
  if (printable.candidate?.specializedSource) {
    printable.candidate = { ...printable.candidate, specializedSource: '[omitted; source-only in-memory]' };
  }
  console.log(JSON.stringify(printable, null, 2));
}
