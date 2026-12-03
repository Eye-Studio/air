import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { applyGlassTransmissionMissReuseGraph } from '../tools/candidates/glass-transmission-miss-reuse.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const buildRs = join(root, 'native/build.rs');
const RELIEF_PROFILE = 'world-dry-relief';
const EXPAND = 'glass-expand.wgsl';

function assembleToTemp(envExtra = {}) {
  const outDir = mkdtempSync(join(tmpdir(), 'air-glass-miss-reuse-'));
  const env = { ...process.env, ...envExtra };
  for (const key of [
    'AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE',
    'AIR_GLASS_SKY_STAGE',
    'AIR_NATIVE_RECONSTRUCTED_GLASS_QA',
    'AIR_NATIVE_DIRECTIONAL_SHADOW_QA',
  ]) {
    if (!(key in envExtra)) delete env[key];
  }
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    env,
  });
  return { outDir, result };
}

function reliefGlass(catalog) {
  return catalog.profiles.find((p) => p.id === RELIEF_PROFILE).graphs.find((g) => g.id === 'glass');
}

const { ray, manifest, builder, lightingBuilder, source } = await loadRayTransport('glass');
const tiled = lightingBuilder.splitLightingStage(
  ray.createTiledGlassTransport(builder.generateGlassContinuations(source, { primaryWater: false })), 'glass');
const graph = manifest.buildGlassTransportWGSL(ray, { primaryWater: false, maxSpheres: 32 });
const sharedOn = manifest.buildGlassTransportWGSL(ray, {
  primaryWater: false, maxSpheres: 32, glassTransmissionMissReuse: true,
});
const candidate = applyGlassTransmissionMissReuseGraph(graph, builder.functionRange);
const base = graph.files['glass-expand.wgsl'];
const changed = sharedOn.files['glass-expand.wgsl'];
const fn = (file, name) => builder.functionRange(file, name).text;

test('Prepare stores traceSceneResult exit rays and behind Hit; only Expand changes', () => {
  assert.equal(graph.manifest.bytesPerPixel, 1104);
  assert.equal(candidate.manifest, graph.manifest);
  assert.deepEqual(structuredClone(sharedOn.manifest), structuredClone(graph.manifest));
  assert.deepEqual(Object.keys(candidate.files), Object.keys(graph.files));
  for (const [file, code] of Object.entries(graph.files)) {
    if (file !== 'glass-expand.wgsl') assert.equal(candidate.files[file], code, file);
    if (file !== 'glass-expand.wgsl') assert.equal(sharedOn.files[file], code, file);
  }
  const prep = graph.files['glass-prepare.wgsl'];
  assert.match(fn(prep, 'glassTransmissionPrepare'), /let behindTrace = traceSceneResult\(exitRo, exitDir, 1\.0\)/);
  const prepare = fn(prep, 'glassStagePrepare');
  assert.match(prepare, /legRo = prep\.exitRo/);
  assert.match(prepare, /legRd = prep\.exitDir/);
  assert.match(prepare, /legHit = prep\.behind/);
  assert.equal(fn(changed, 'resolveSceneHit'), fn(base, 'resolveSceneHit'));
  assert.equal(fn(changed, 'traceSceneResult'), fn(base, 'traceSceneResult'));
});

test('Expand reuses prepared canonical miss without repeat resolve; zero and non-miss keep fallback', () => {
  assert.match(changed, /if \(leg\.hit\.t == -1\.0\) \{\s*skipAtm = 1\.0;\s*dist = leg\.hit\.t;\s*\}/);
  assert.match(changed, /else \{\s*resolved = resolveSceneHit\(leg\.ro, leg\.rd, 1\.0\)/);
  assert.throws(() => applyGlassTransmissionMissReuseGraph(candidate), /domain/);
  assert.deepEqual(applyGlassTransmissionMissReuseGraph(graph).files, candidate.files);
  assert.deepEqual({ ...sharedOn.files }, { ...candidate.files });
  assert.deepEqual(manifest.buildGlassTransportWGSL(ray, { primaryWater: false, maxSpheres: 32 }).files, graph.files);
  assert.throws(() => manifest.buildGlassTransportWGSL(ray, {
    primaryWater: true, maxSpheres: 32, glassTransmissionMissReuse: true,
  }), /primaryWater=false/);
  assert.throws(() => manifest.buildGlassTransportWGSL(ray, {
    primaryWater: false, maxSpheres: 32, glassSkyStage: true, glassTransmissionMissReuse: true,
  }), /glassSkyStage/);
  assert.throws(() => manifest.buildGlassTransportWGSL(ray, {
    primaryWater: false, maxSpheres: 32, glassTransmissionMissReuse: true,
  }, { reconstructLeaf: true }), /912-byte|reconstructLeaf/);
});

test('strict pins reject drift, wet graph and policy mutation', () => {
  assert.throws(() => applyGlassTransmissionMissReuseGraph({ files: {} }), /domain/);
  assert.throws(() => applyGlassTransmissionMissReuseGraph(
    manifest.buildGlassTransportWGSL(ray, { primaryWater: true, maxSpheres: 32 })), /ABI/);
  const drift = base.replace(fn(base, 'resolveSceneHit'), fn(base, 'resolveSceneHit').replace('{', '{\n// drift'));
  assert.throws(() => applyGlassTransmissionMissReuseGraph({ ...graph, files: { ...graph.files,
    'glass-expand.wgsl': drift } }, builder.functionRange), /drift/);
  const policy = base.replace('leg.hit.t <= 0.0', 'leg.hit.t < -2.0');
  assert.throws(() => applyGlassTransmissionMissReuseGraph({ ...graph, files: { ...graph.files,
    'glass-expand.wgsl': policy } }), /policy missing|anchor/);
});

function expandResolve(block, leg, query) {
  const run = new Function('leg', 'resolveSceneHit', `var resolved = leg.hit;
  var dist = leg.pathDist;
  var skipAtm = 0.0;
  ${block}
  return { resolved, dist, skipAtm };`);
  let queries = 0;
  const proxy = (...args) => { queries++; return query(...args); };
  return { ...run(leg, proxy), queries };
}

test('prepared miss t=-1 keeps skipAtm=1 and dist=-1 without calling resolveSceneHit', () => {
  const miss = { hit: { t: -1 }, pathDist: 120, reflectPolicy: 0, fullShade: 1 };
  const repeat = expandResolve(`if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
    if (resolved.t < 0.0) { skipAtm = 1.0; }
    dist = resolved.t;
  }`, miss, () => ({ t: -1 }));
  const reuse = expandResolve(`if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    if (leg.hit.t == -1.0) { skipAtm = 1.0; dist = leg.hit.t; }
    else { resolved = resolveSceneHit(leg.ro, leg.rd, 1.0); if (resolved.t < 0.0) { skipAtm = 1.0; } dist = resolved.t; }
  }`, miss, () => { throw Error('unexpected query'); });
  assert.equal(repeat.skipAtm, 1);
  assert.equal(repeat.dist, -1);
  assert.equal(reuse.dist, -1);
  assert.equal(reuse.skipAtm, 1);
  assert.equal(reuse.queries, 0);
  assert.equal(repeat.queries, 1);
});

test('unexpected negative t still requeries resolveSceneHit', () => {
  const branch = `if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    if (leg.hit.t == -1.0) { skipAtm = 1.0; dist = leg.hit.t; }
    else { resolved = resolveSceneHit(leg.ro, leg.rd, 1.0); if (resolved.t < 0.0) { skipAtm = 1.0; } dist = resolved.t; }
  }`;
  const odd = { hit: { t: -0.5 }, pathDist: 50, reflectPolicy: 0, fullShade: 1 };
  const result = expandResolve(branch, odd, () => ({ t: -1 }));
  assert.equal(result.queries, 1);
  assert.equal(result.skipAtm, 1);
  assert.equal(result.dist, -1);
});

test('t==0 and positive hit still requery resolveSceneHit', () => {
  const zero = { hit: { t: 0 }, pathDist: 0, reflectPolicy: 0, fullShade: 1 };
  const hit = { t: 3 };
  const query = () => hit;
  const branch = `if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    if (leg.hit.t == -1.0) { skipAtm = 1.0; dist = leg.hit.t; }
    else { resolved = resolveSceneHit(leg.ro, leg.rd, 1.0); if (resolved.t < 0.0) { skipAtm = 1.0; } dist = resolved.t; }
  }`;
  assert.deepEqual(expandResolve(branch, zero, query), expandResolve(`if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0); if (resolved.t < 0.0) { skipAtm = 1.0; } dist = resolved.t;
  }`, zero, query));
  assert.equal(expandResolve(branch, zero, query).dist, 3);
  const reflect = expandResolve(branch, { hit: { t: 2 }, pathDist: 2, reflectPolicy: 1, fullShade: 1 },
    () => { throw Error('query'); });
  assert.equal(reflect.queries, 0);
  assert.equal(reflect.dist, 2);
});

test('actual dry GlassExpand module validates with Naga when harness is present', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR unavailable; coordinator runs Naga',
}, () => {
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
    input: changed, encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('build.rs and assembler expose AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE opt-in', () => {
  const build = readFileSync(buildRs, 'utf8');
  assert.match(build, /cargo:rerun-if-env-changed=AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE/);
  const assemble = readFileSync(assembleScript, 'utf8');
  assert.match(assemble, /resolveGlassTransmissionMissReuseOptIn/);
  assert.match(assemble, /glassTransmissionMissReuse: true/);
});

test('native export: default bytes preserved; opt-in changes only relief Glass expand', () => {
  const baseline = assembleToTemp({});
  const opted = assembleToTemp({ AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE: '1' });
  const invalid = assembleToTemp({ AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE: '2' });
  try {
    assert.equal(baseline.result.status, 0, baseline.result.stderr || baseline.result.stdout);
    assert.equal(opted.result.status, 0, opted.result.stderr || opted.result.stdout);
    assert.notEqual(invalid.result.status, 0);
    assert.match(`${invalid.result.stderr || ''}${invalid.result.stdout || ''}`,
      /Invalid AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE/);

    const baseCatalog = JSON.parse(readFileSync(join(baseline.outDir, 'ray-native-profiles.json'), 'utf8'));
    const optCatalog = JSON.parse(readFileSync(join(opted.outDir, 'ray-native-profiles.json'), 'utf8'));
    assert.deepEqual(reliefGlass(baseCatalog), reliefGlass(optCatalog),
      'relief Glass manifest and stage descriptors must match');

    const expandRel = `ray-profiles/${RELIEF_PROFILE}/${EXPAND}`;
    const baseExpand = readFileSync(join(baseline.outDir, expandRel), 'utf8');
    const optExpand = readFileSync(join(opted.outDir, expandRel), 'utf8');
    assert.notEqual(baseExpand, optExpand);
    assert.match(optExpand, /if \(leg\.hit\.t == -1\.0\)/);
    assert.match(optExpand, /preparedTransmissionMissReuseApplied/);
    const stagedExpand = 'ray-staged/glass-expand.wgsl';
    assert.equal(readFileSync(join(opted.outDir, stagedExpand), 'utf8'),
      readFileSync(join(baseline.outDir, stagedExpand), 'utf8'), 'staged catalog must stay baseline');
    assert.equal(
      readFileSync(join(baseline.outDir, `ray-profiles/world-dry/${EXPAND}`), 'utf8'),
      readFileSync(join(opted.outDir, `ray-profiles/world-dry/${EXPAND}`), 'utf8'),
      'world-dry must stay baseline',
    );

    const zero = assembleToTemp({ AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE: '0' });
    try {
      assert.equal(zero.result.status, 0, zero.result.stderr || zero.result.stdout);
      assert.equal(
        readFileSync(join(zero.outDir, expandRel), 'utf8'),
        baseExpand,
      );
    } finally {
      rmSync(zero.outDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(baseline.outDir, { recursive: true, force: true });
    rmSync(opted.outDir, { recursive: true, force: true });
    if (existsSync(invalid.outDir)) rmSync(invalid.outDir, { recursive: true, force: true });
  }
});

test('native export rejects incompatible Glass Sky, reconstructed and directional QA', () => {
  for (const [label, env] of [
    ['Glass Sky', { AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE: '1', AIR_GLASS_SKY_STAGE: '1' }],
    ['reconstructed Glass', { AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE: '1', AIR_NATIVE_RECONSTRUCTED_GLASS_QA: '1' }],
    ['directional shadow', { AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE: '1', AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '1' }],
  ]) {
    const run = assembleToTemp(env);
    try {
      assert.notEqual(run.result.status, 0, label);
      assert.match(`${run.result.stderr || ''}${run.result.stdout || ''}`, /cannot be combined/i);
    } finally {
      rmSync(run.outDir, { recursive: true, force: true });
    }
  }
});
