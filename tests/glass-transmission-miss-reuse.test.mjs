import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { applyGlassTransmissionMissReuseGraph } from '../tools/candidates/glass-transmission-miss-reuse.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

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
