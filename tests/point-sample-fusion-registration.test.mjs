import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerPointSampleFusion } from '../shaders/webgpu/point-sample-fusion-registration.mjs';
import { fuseSinglePointTraceSample } from '../shaders/webgpu/point-sample-fusion.mjs';
import { elideRegionalCoarseParent } from '../shaders/webgpu/regional-parent-elision.mjs';
import { specializeSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-source.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

test('registration exposes only the frozen, exact pure transform and is idempotent across hosts', () => {
  const target = {}, api = registerPointSampleFusion(target);
  assert.deepEqual(Object.keys(target), ['EnginePointSampleFusion']);
  assert.deepEqual(Object.keys(api), ['fuseSinglePointTraceSample', 'elideRegionalCoarseParent']);
  assert.ok(Object.isFrozen(api));
  assert.equal(target.EnginePointSampleFusion, api);
  assert.equal(api.fuseSinglePointTraceSample, fuseSinglePointTraceSample);
  assert.equal(api.elideRegionalCoarseParent, elideRegionalCoarseParent);
  assert.equal(registerPointSampleFusion(target), api);
  assert.equal(registerPointSampleFusion({}), api);
  assert.throws(() => { api.fuseSinglePointTraceSample = () => {}; }, TypeError);
});

test('invalid targets and conflicting registrations reject without replacing an existing API', () => {
  for (const target of [null, undefined, false, 1, 'window', () => {}]) {
    assert.throws(() => registerPointSampleFusion(target), /registration target/);
  }
  for (const conflict of [{}, {fuseSinglePointTraceSample() {}}, true,
    { fuseSinglePointTraceSample, elideRegionalCoarseParent() {} }]) {
    const target = {EnginePointSampleFusion: conflict};
    assert.throws(() => registerPointSampleFusion(target), /Conflicting/);
    assert.equal(target.EnginePointSampleFusion, conflict);
  }
  const target = {EnginePointSampleFusion: {fuseSinglePointTraceSample}};
  const api = registerPointSampleFusion(target);
  assert.equal(api.fuseSinglePointTraceSample, fuseSinglePointTraceSample);
  assert.ok(Object.isFrozen(api));
});

test('all three assigned loaders register the shared API before shader construction/readiness', () => {
  for (const [path, call, boundary] of [
    ['env/browser/modules.mjs', 'registerPointSampleFusion(window);', 'window.EngineBrowserModules.ready();'],
    ['native/tools/assemble-shaders.mjs', 'registerPointSampleFusion(ctx.window);', 'vm.createContext(ctx);'],
    ['tests/helpers/ray-transport.mjs', 'registerPointSampleFusion(context.window);', 'vm.createContext(context);'],
  ]) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    assert.match(source, /import .*registerPointSampleFusion.*point-sample-fusion-registration\.mjs/);
    const at = source.indexOf(call), before = source.indexOf(boundary);
    assert.ok(at >= 0 && before > at, path + ': registration must precede ' + boundary);
    assert.equal(source.split(call).length, 2, path + ': one registration site');
  }
  const pure = readFileSync(new URL('../shaders/webgpu/point-sample-fusion.mjs', import.meta.url), 'utf8');
  const helperImport = "import { elideOpaquePointParent } from './point-parent-elision.mjs';";
  assert.equal(pure.split(helperImport).length, 2, 'one exact relative pure helper import');
  const dependencies = /\bimport\s|\bimport\s*\(|\brequire\s*\(|\bexport\s+[^;]*\bfrom\s|\b(?:process|window|document|navigator|globalThis|XMLHttpRequest|WebSocket)\b|\b(?:fetch|readFileSync|writeFileSync|setTimeout|setInterval)\s*\(|node:|tools\//;
  assert.doesNotMatch(pure.replace(helperImport, ''), dependencies);
  const helper = readFileSync(new URL('../shaders/webgpu/point-parent-elision.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(helper, dependencies, 'parent elision has no imports, host state or IO');
  const regional = readFileSync(new URL('../shaders/webgpu/regional-parent-elision.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(regional, dependencies, 'regional elision has no imports, host state or IO');
  const registration = readFileSync(new URL('../shaders/webgpu/point-sample-fusion-registration.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(registration, /\bwindow\b|\bprocess\b|\bfetch\s*\(|tools\/|\.wgsl/);
});

const loaded = await loadRayTransport('specular');

test('actual transport loader exposes the registered transform and canonical source behavior unchanged', () => {
  const {window: host, ray} = loaded;
  assert.ok(Object.isFrozen(host.EnginePointSampleFusion));
  assert.equal(host.EnginePointSampleFusion.fuseSinglePointTraceSample, fuseSinglePointTraceSample);
  const range = host.EngineWgslModuleSelector.functionRange;
  const source = specializeSinglePointReliefSource(ray.createGlobalReliefWGSL(), range);
  assert.equal(host.EnginePointSampleFusion.fuseSinglePointTraceSample(source, range),
    fuseSinglePointTraceSample(source, range));
  assert.throws(() => host.EnginePointSampleFusion.fuseSinglePointTraceSample('not canonical', range), /canonical/);
});

test('registration alone leaves default compute and four transport-family outputs unchanged', () => {
  const {window: host, manifest, ray} = loaded;
  const api = host.EnginePointSampleFusion;
  const params = {maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true,
    reliefSourceCapability: 'single-point-v3'};
  const generate = () => ({
    trace: manifest.buildRayPassWGSL(ray, 'trace', params),
    ...Object.fromEntries(['Direct', 'Glass', 'Specular', 'Glossy'].map(family =>
      [family, manifest[`build${family}TransportWGSL`](ray, params)])),
  });
  try {
    delete host.EnginePointSampleFusion;
    const before = generate();
    registerPointSampleFusion(host);
    const after = generate();
    assert.deepEqual(after, before);
    assert.doesNotMatch(after.trace, /pointSampleFusion:|fn pointFusion/);
    for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
      for (const source of Object.values(after[family].files)) {
        assert.doesNotMatch(source, /pointSampleFusion:|fn pointFusion/);
      }
    }
  } finally { host.EnginePointSampleFusion = api; }
});
