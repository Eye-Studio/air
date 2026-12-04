import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { registerPointPairReliefSource } from '../shaders/webgpu/point-pair-relief-registration.mjs';
import { specializePointPairReliefSource as shared } from '../shaders/webgpu/point-pair-relief-source.mjs';
import { specializePointPairReliefSource as tools } from '../tools/candidates/point-pair-relief-source.mjs';
const { ray, manifest, window: host } = await loadRayTransport('specular');
const selector = host.EngineWgslModuleSelector, capability = 'point-pair-v3-v4';
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
const expected = (source, entry, prune = true, traceActorCoordinateQA = false) => {
  if (!source.includes('fn globalReliefHeaderOk(')) return source;
  const changed = shared(source, selector.functionRange, traceActorCoordinateQA ? { traceActorCoordinateQA: true } : undefined);
  return prune ? selector.selectStageModuleSource(changed, entry) : changed;
};
test('shared implementation and registration are identical in tools, browser and native assemblers', () => {
  assert.equal(tools, shared);
  const target = {}, api = registerPointPairReliefSource(target);
  assert.ok(Object.isFrozen(api)); assert.equal(registerPointPairReliefSource(target), api);
  assert.equal(api.specializePointPairReliefSource, shared);
  assert.throws(() => registerPointPairReliefSource(null), /target/);
  assert.throws(() => registerPointPairReliefSource({ EnginePointPairReliefSource: {} }), /Conflicting/);
  for (const file of ['env/browser/modules.mjs', 'native/tools/assemble-shaders.mjs', 'native/tools/validate-pro-passes.mjs']) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.match(source, /import .*registerPointPairReliefSource.*point-pair-relief-registration\.mjs/);
    assert.match(source, /registerPointPairReliefSource\((?:ctx\.)?window\)/);
  }
  assert.doesNotMatch(readFileSync(new URL('../shaders/webgpu/point-pair-relief-source.mjs', import.meta.url), 'utf8'), /\bimport\s|\brequire\(|\bprocess\b|\bwindow\b/);
});
test('selected and unpruned four-family graphs preserve ordinary source and resource ABI', () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const params = { ...base, primaryWater, cloudTransport, reliefDirectionalBounds: !primaryWater };
    for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) for (const prune of [false, true]) {
      const build = manifest[`build${family}TransportWGSL`], p = { ...params, pruneStageFunctions: prune };
      const original = build(ray, p), candidate = build(ray, { ...p, reliefSourceCapability: capability });
      assert.deepEqual(build(ray, { ...p, reliefSourceCapability: 'full' }), original);
      assert.deepEqual(candidate.manifest, original.manifest);
      assert.deepEqual(Object.keys(candidate.files), Object.keys(original.files));
      for (const [file, source] of Object.entries(original.files)) {
        assert.equal(candidate.files[file], expected(source, original.manifest.entryPoint, prune));
      }
    }
  }
  for (const id of ['trace', 'atmosphere', 'indirect', 'resolve', 'preview', 'transmissionFallback', 'output']) {
    const source = manifest.buildRayPassWGSL(ray, id, base);
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: capability }),
      expected(source, manifest.PASSES[id].entryPoints.compute));
  }
});
test('rocketTraceActorCoordinateQA applies only on trace pass; disabled and non-trace stay byte-identical', () => {
  const qa = { ...base, reliefSourceCapability: capability, rocketTraceActorCoordinateQA: true };
  const trace = manifest.buildRayPassWGSL(ray, 'trace', qa);
  const traceOff = manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: capability });
  assert.notEqual(trace, traceOff);
  assert.match(trace, /pointPairReliefTraceActorCoordinateQA:v1/);
  assert.match(trace, /let actorCoordinate = pointHeightCoordinate\(actorFrame, pos\)/);
  for (const id of ['atmosphere', 'output', 'resolve', 'preview']) {
  assert.equal(manifest.buildRayPassWGSL(ray, id, qa),
    manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: capability }), id);
  }
  for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const build = manifest[`build${family}TransportWGSL`];
    assert.deepEqual(build(ray, { ...base, reliefSourceCapability: capability, rocketTraceActorCoordinateQA: true }),
      build(ray, { ...base, reliefSourceCapability: capability }), family);
  }
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace',
    { ...base, reliefSourceCapability: 'single-point-v3', rocketTraceActorCoordinateQA: true }), /point-pair-v3-v4/);
});

test('rocketTraceActorCoordinateQA rejects incompatible capability before assembly', () => {
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...base, rocketTraceActorCoordinateQA: true }), /point-pair-v3-v4/);
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: 'regional-v1', rocketTraceActorCoordinateQA: true }), /point-pair-v3-v4/);
});

test('missing registration and incompatible graph reject instead of silently changing geometry', () => {
  for (const extra of [{ globalRelief: false }, { worldGeometry: false }, { reliefSourceCapability: 'invalid' }]) {
    assert.throws(() => manifest.buildSpecularTransportWGSL(ray, { ...base, reliefSourceCapability: capability, ...extra }), /capability/);
  }
  const saved = host.EnginePointPairReliefSource;
  try {
    delete host.EnginePointPairReliefSource;
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: capability }), /generator missing/);
    assert.equal(manifest.buildRayPassWGSL(ray, 'trace', base), manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: 'full' }));
  } finally { host.EnginePointPairReliefSource = saved; }
});
const fallback = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('Naga validates shared selected wet/dry clear/cloud transport modules', { skip: !validator }, t => {
  let count = 0;
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const graph = manifest[`build${family}TransportWGSL`](ray, { ...base, primaryWater, cloudTransport,
      reliefDirectionalBounds: !primaryWater, reliefSourceCapability: capability });
    for (const source of Object.values(graph.files)) {
      if (!source.includes('pointPairReliefSource:')) continue;
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr); count++;
    }
  }
  assert.ok(count >= 16); t.diagnostic(`Actual shared Naga modules: ${count}`);
});
