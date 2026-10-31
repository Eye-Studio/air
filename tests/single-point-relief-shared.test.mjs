import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { registerSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-registration.mjs';
import { specializeSinglePointReliefSource as shared } from '../shaders/webgpu/single-point-relief-source.mjs';
import { specializeSinglePointReliefSource as tools } from '../tools/candidates/single-point-relief-source.mjs';

const { ray, manifest, window: host } = await loadRayTransport('specular');
const selector = host.EngineWgslModuleSelector;
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
const families = ['Direct', 'Glass', 'Specular', 'Glossy'];
const expected = (s, entry, prune = true) => {
  if (!s.includes('fn globalReliefHeaderOk(')) return s;
  const changed = shared(s, selector.functionRange);
  return prune ? selector.selectStageModuleSource(changed, entry) : changed;
};

test('shared registration is immutable/idempotent; tools export is the exact shared implementation', () => {
  assert.equal(tools, shared);
  const target = {}, api = registerSinglePointReliefSource(target);
  assert.ok(Object.isFrozen(api));
  assert.equal(registerSinglePointReliefSource(target), api);
  assert.equal(api.specializeSinglePointReliefSource, shared);
  assert.throws(() => registerSinglePointReliefSource(null), /target/);
  assert.throws(() => registerSinglePointReliefSource({ EngineSinglePointReliefSource: {} }), /Conflicting/);
  for (const file of ['env/browser/modules.mjs', 'native/tools/assemble-shaders.mjs', 'native/tools/validate-pro-passes.mjs']) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.match(source, /import .*registerSinglePointReliefSource.*single-point-relief-registration\.mjs/);
    assert.match(source, /registerSinglePointReliefSource\((?:ctx\.)?window\)/);
  }
  const pure = readFileSync(new URL('../shaders/webgpu/single-point-relief-source.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(pure, /\bimport\s|\brequire\(|\bprocess\b|\bwindow\b/);
});

test('all four families preserve default/full and ABI; explicit shared selection equals the validated transform', () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const params = { ...base, primaryWater, cloudTransport, reliefDirectionalBounds: !primaryWater };
    for (const family of families) {
      const build = manifest[`build${family}TransportWGSL`];
      const original = build(ray, params);
      assert.deepEqual(build(ray, { ...params, reliefSourceCapability: 'full' }), original);
      const candidate = build(ray, { ...params, reliefSourceCapability: 'single-point-v3' });
      assert.deepEqual(candidate.manifest, original.manifest);
      assert.deepEqual(Object.keys(candidate.files), Object.keys(original.files));
      for (const [file, source] of Object.entries(original.files)) {
        assert.equal(candidate.files[file], expected(source, original.manifest.entryPoint), family + '/' + file);
        if (!source.includes('fn globalReliefHeaderOk(')) assert.equal(candidate.files[file], source);
      }
    }
  }
});

test('unpruned graphs and simple compute passes use the same capability without changing ordinary paths', () => {
  for (const family of families) {
    const build = manifest[`build${family}TransportWGSL`];
    const params = { ...base, pruneStageFunctions: false };
    const old = build(ray, params), candidate = build(ray, { ...params, reliefSourceCapability: 'single-point-v3' });
    assert.deepEqual(candidate.manifest, old.manifest);
    for (const [file, source] of Object.entries(old.files)) {
      assert.equal(candidate.files[file], expected(source, old.manifest.entryPoint, false));
    }
  }
  for (const id of ['trace', 'atmosphere', 'indirect', 'resolve', 'preview', 'transmissionFallback', 'output']) {
    const old = manifest.buildRayPassWGSL(ray, id, base);
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: 'full' }), old);
    const candidate = manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: 'single-point-v3' });
    assert.equal(candidate, expected(old, manifest.PASSES[id].entryPoints.compute), id);
  }
});

test('incompatible graph or missing registration rejects; pinned policy drift cannot silently fall back', () => {
  for (const extra of [{ globalRelief: false }, { worldGeometry: false }, { reliefSourceCapability: 'single-point-v4' }]) {
    const params = { ...base, reliefSourceCapability: 'single-point-v3', ...extra };
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', params), /capability/);
    assert.throws(() => manifest.buildSpecularTransportWGSL(ray, params), /capability/);
  }
  const saved = host.EngineSinglePointReliefSource;
  try {
    delete host.EngineSinglePointReliefSource;
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: 'single-point-v3' }), /generator missing/);
    assert.equal(manifest.buildRayPassWGSL(ray, 'trace', base), manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: 'full' }));
  } finally { host.EngineSinglePointReliefSource = saved; }
  const s = ray.createGlobalReliefWGSL(), old = selector.functionRange(s, 'globalReliefHeaderOk').text;
  assert.throws(() => shared(s.replace(old, old.replace('version != 1.0', 'version != 9.0')), selector.functionRange), /policy drift/);
});

const fallback = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates shared selected four-family wet/dry clear/cloud profile outputs', { skip: !validator }, t => {
  let count = 0;
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) for (const family of families) {
    const graph = manifest[`build${family}TransportWGSL`](ray, { ...base, primaryWater, cloudTransport,
      reliefDirectionalBounds: !primaryWater, reliefSourceCapability: 'single-point-v3' });
    for (const source of Object.values(graph.files)) {
      if (!source.includes('singlePointReliefSource:')) continue;
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
      count++;
    }
  }
  assert.ok(count >= 16); t.diagnostic(`Actual Naga shared selected modules: ${count}`);
});
