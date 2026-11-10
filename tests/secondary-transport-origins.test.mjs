import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useSecondarySkyOrigins } from '../shaders/webgpu/secondary-sky-origin.mjs';
import { useSecondaryPathAtmosphere } from '../shaders/webgpu/secondary-path-atmosphere.mjs';
import { applySecondaryTransportOrigins as apply, registerSecondaryTransportOrigins as register }
  from '../shaders/webgpu/secondary-transport-origins.mjs';

const h = await loadRayTransport('glass');
const selector = h.window.EngineWgslModuleSelector;
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const cases = ['Direct', 'Glass', 'Specular', 'Glossy'].flatMap(kind => [false, true].map(primaryWater => ({
  kind, primaryWater,
  graph: h.manifest[`build${kind}TransportWGSL`](ray, { maxSpheres: 32, worldGeometry: true,
    globalRelief: false, orbitalGeometry: true, primaryWater, cloudTransport: false }),
})));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

for (const { kind, primaryWater, graph } of cases) {
  test(`${kind} ${primaryWater ? 'wet' : 'dry'} applies paired origins with actual shared pruning`, () => {
    const snapshot = JSON.stringify(graph);
    freeze(graph);
    let calls = 0, changed = 0, unchanged = 0;
    const result = apply(graph, { functionRange: selector.functionRange,
      selectStageModuleSource(source, entryPoint) {
        calls++;
        assert.equal(entryPoint, graph.manifest.entryPoint);
        return selector.selectStageModuleSource(source, entryPoint);
      } });
    assert.notEqual(result, graph);
    assert.notEqual(result.files, graph.files);
    assert.notEqual(result.manifest, graph.manifest);
    assert.deepEqual(Object.keys(result.files), Object.keys(graph.files));
    const { secondaryOriginPolicy, ...manifest } = result.manifest;
    assert.equal(secondaryOriginPolicy, 'secondary-origins-v1');
    assert.equal(JSON.stringify(manifest), JSON.stringify(graph.manifest));
    for (const key of Object.keys(graph.manifest)) assert.equal(result.manifest[key], graph.manifest[key]);
    for (const [name, source] of Object.entries(graph.files)) {
      const paired = useSecondaryPathAtmosphere(
        useSecondarySkyOrigins(source, selector.functionRange), selector.functionRange);
      if (paired === source) {
        unchanged++;
        assert.equal(result.files[name], source);
      } else {
        changed++;
        assert.equal(result.files[name], selector.selectStageModuleSource(paired, graph.manifest.entryPoint));
        assert.equal(selector.selectStageModuleSource(result.files[name], graph.manifest.entryPoint), result.files[name]);
        assert.doesNotMatch(result.files[name], /getSkyColor\((?:rd|leaf\.rd)\)/);
      }
    }
    if (kind !== 'Direct' || primaryWater) assert.ok(changed > 0);
    assert.ok(unchanged > 0);
    assert.equal(calls, changed);
    assert.equal(JSON.stringify(graph), snapshot);
    assert.throws(() => apply(result, selector), /already applied/);
    assert.equal('secondaryOriginPolicy' in graph.manifest, false);
  });
}

test('registration is explicit, idempotent and rejects every conflicting slot', () => {
  const target = {};
  assert.equal(h.window.EngineSecondaryTransportOrigins, undefined);
  const registered = register(target);
  assert.equal(registered.apply, apply);
  assert.equal(register(target), registered);
  assert.equal(target.EngineSecondaryTransportOrigins, registered);
  assert.ok(Object.isFrozen(registered));
  for (const existing of [null, false, 0, {}, { apply() {} }]) {
    const conflict = { EngineSecondaryTransportOrigins: existing };
    assert.throws(() => register(conflict), /Conflicting/);
    assert.equal(conflict.EngineSecondaryTransportOrigins, existing);
  }
  for (const bad of [null, undefined, [], 'global', () => {}]) assert.throws(() => register(bad), TypeError);
});

test('bad graphs and dependencies reject without mutating inputs', () => {
  const graph = cases[1].graph;
  for (const bad of [null, undefined, {}, [], { functionRange: selector.functionRange },
    { selectStageModuleSource: selector.selectStageModuleSource }]) assert.throws(() => apply(graph, bad), TypeError);
  for (const bad of [null, [], {}, { ...graph, files: {} }, { ...graph, files: { bad: 1 } },
    { ...graph, manifest: {} }, { ...graph, manifest: { ...graph.manifest, entryPoint: '' } },
    { ...graph, manifest: { ...graph.manifest, stages: ['missing.wgsl'] } },
    { ...graph, manifest: { ...graph.manifest, secondaryOriginPolicy: false } }]) {
    assert.throws(() => apply(bad, selector));
  }
  assert.throws(() => apply(graph, { ...selector, selectStageModuleSource: () => null }), /return WGSL/);
  assert.throws(() => apply(graph, { ...selector, selectStageModuleSource() { throw Error('selector failure'); } }), /selector failure/);
  const nonRadiometric = h.manifest.buildDirectTransportWGSL(h.ray, { maxSpheres: 32, primaryWater: true });
  assert.throws(() => apply(nonRadiometric, selector), /Radiometric/);
});

test('late optical application and partially corrected sources reject even in unchanged files', () => {
  const graph = cases[0].graph;
  const name = Object.keys(graph.files).find(name => {
    const source = graph.files[name];
    return useSecondaryPathAtmosphere(useSecondarySkyOrigins(source, selector.functionRange), selector.functionRange) === source;
  });
  assert.ok(name);
  for (const extra of ['\nfn apertureStateCameraPos() -> vec3f { return vec3f(0.0); }',
    '\n// secondarySkyOrigin:v1\n', '\n// secondaryPathAtmosphere:v1\n',
    '\nfn getSecondarySkyColorAt() {}', '\nfn addSecondaryPathAtmosphereAt() {}']) {
    const candidate = freeze({ ...graph, files: { ...graph.files, [name]: graph.files[name] + extra } });
    const snapshot = JSON.stringify(candidate);
    assert.throws(() => apply(candidate, selector), /before optical|already applied/);
    assert.equal(JSON.stringify(candidate), snapshot);
  }
});

const validator = fileURLToPath(new URL('../native/target/debug/wgsl-validate'
  + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
test('actual wet/dry graph outputs pass existing Naga validator',
  { skip: existsSync(validator) ? false : 'Existing wgsl-validate executable unavailable' }, () => {
    for (const { kind, primaryWater, graph } of cases) {
      const result = apply(graph, selector);
      for (const [name, source] of Object.entries(result.files)) {
        const checked = spawnSync(validator, [], { input: source, encoding: 'utf8', timeout: 30000 });
        assert.equal(checked.status, 0, `${kind} water=${primaryWater} ${name}: ${checked.error ?? checked.stderr}`);
      }
    }
  });
