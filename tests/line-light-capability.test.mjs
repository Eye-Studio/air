import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const host = read('rhi/webgpu.js');
const pipelines = read('rhi/webgpu-pro-pipelines.js');
const invalid = [null, 0, 1, 'false', '', [], {}, NaN];
const heavyNames = [...ray.createRayLineLightShadingWGSL().matchAll(/\bfn\s+(\w+)\(/g)]
  .map(match => match[1]).filter(name => name !== 'shadeLineLights');
const graphs = new Map();

test('default and true preserve the control-corrected line-light WGSL hash; false is only a canonical zero stub', () => {
  const full = ray.createRayLineLightShadingWGSL();
  assert.equal(full, ray.createRayLineLightShadingWGSL(true));
  assert.equal(createHash('sha256').update(full).digest('hex'),
    '9c847ab2ef5d7a287246d7222df897408a67117aab61a86af93b646d101316b2');
  const reduced = ray.createRayLineLightShadingWGSL(false);
  const signature = 'fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f, allowShadows: f32) -> vec3f';
  assert.ok(full.includes(signature));
  assert.equal(reduced.trim(), `${signature} {\n  return vec3f(0.0);\n}`);
  assert.ok(heavyNames.length >= 9);
  for (const value of invalid) {
    assert.throws(() => ray.createRayLineLightShadingWGSL(value), /lineLighting must be boolean/);
  }
});

test('every active plain pass preserves default=true and forwards explicit false to both shading chunk lists', () => {
  let affected = 0;
  for (const { id, status } of manifest.listRayPasses()) {
    if (status !== 'active') continue;
    const options = { maxSpheres: 32, pruneStageFunctions: false };
    const full = manifest.buildRayPassWGSL(ray, id, options);
    assert.equal(full, manifest.buildRayPassWGSL(ray, id, { ...options, lineLighting: true }), id);
    assert.equal(manifest.buildRayPassWGSL(ray,id,{maxSpheres:32}),
      manifest.buildRayPassWGSL(ray,id,{maxSpheres:32,lineLighting:true}),id+' selected default');
    if (!full.includes('fn shadeLineLights(')) continue;
    affected++;
    const reduced = manifest.buildRayPassWGSL(ray, id, { ...options, lineLighting: false });
    assert.ok(reduced.includes(ray.createRayLineLightShadingWGSL(false)), id);
    for (const name of heavyNames) assert.ok(!reduced.includes(`fn ${name}(`), `${id}: ${name}`);
    const selected=manifest.buildRayPassWGSL(ray,id,{maxSpheres:32,lineLighting:false});
    for(const name of heavyNames)assert.ok(!selected.includes(`fn ${name}(`),`${id}: selected ${name}`);
    if(selected.includes('fn shadeLineLights('))assert.ok(selected.includes(ray.createRayLineLightShadingWGSL(false)),id+' selected stub');
    for (const value of invalid) {
      assert.throws(() => manifest.buildRayPassWGSL(ray, id, { lineLighting: value }), /must be boolean/, id);
    }
  }
  assert.ok(affected >= 6, 'monolithic and shared Pro shading consumers exercised');
});

for (const kind of ['direct', 'glass', 'specular']) {
  test(`${kind} stage graph preserves default=true, prunes line-shadow closure, and retains headlamp/sun`, () => {
    const build = manifest[`build${kind[0].toUpperCase()}${kind.slice(1)}TransportWGSL`];
    const full = build(ray, { maxSpheres: 32 });
    const explicit = build(ray, { maxSpheres: 32, lineLighting: true });
    const reduced = build(ray, { maxSpheres: 32, lineLighting: false });
    assert.deepEqual(full.files, explicit.files);
    assert.deepEqual(reduced.manifest, full.manifest, 'capability must not change graph/record ABI');
    const localName = `${kind}-lighting.wgsl`;
    for (const [file, code] of Object.entries(reduced.files)) {
      for (const [, name] of code.matchAll(/\bfn\s+(\w+)\(/g)) {
        if (name !== 'shadeLineLights') assert.equal(builder.functionRange(code, name).text,
          builder.functionRange(full.files[file], name).text, `${file}: retained ${name}`);
      }
    }
    const local = reduced.files[localName];
    assert.ok(local.includes(ray.createRayLineLightShadingWGSL(false).trim()));
    for (const name of heavyNames) {
      assert.ok(full.files[localName].includes(`fn ${name}(`), `baseline reaches ${name}`);
      assert.ok(!local.includes(`fn ${name}(`), `false prunes ${name}`);
    }
    assert.ok(local.length < full.files[localName].length);
    assert.equal(builder.functionRange(local, 'headlampShadow').text,
      builder.functionRange(full.files[localName], 'headlampShadow').text);
    for (const name of ['directionalShadow', 'sunAtmosphereColor']) {
      const files = Object.keys(full.files).filter(file => full.files[file].includes(`fn ${name}(`));
      assert.ok(files.length > 0, `${name} remains reachable`);
      for (const file of files) assert.equal(builder.functionRange(reduced.files[file], name).text,
        builder.functionRange(full.files[file], name).text, `${file}: ${name}`);
    }
    graphs.set(kind, { full, reduced });
    for (const value of invalid) assert.throws(() => build(ray, { lineLighting: value }), /must be boolean/);
  });
}

test('host options default to true, strictly validate booleans, and forward scene topology to staged/plain builders', () => {
  for (const source of [host, pipelines]) {
    assert.match(source, /lineLighting = true/);
    assert.match(source, /if \(typeof lineLighting !== 'boolean'\) throw new TypeError\('lineLighting must be boolean'\)/);
    const guard = source.match(/if \(typeof lineLighting !== 'boolean'\)[^\n]+/)[0];
    const run = new Function('lineLighting', guard);
    run(true);
    run(false);
    for (const value of invalid) assert.throws(() => run(value), /must be boolean/);
  }
  assert.match(host, /createWebGPUProRenderPipelines\(device, \{[^}]*\blineLighting,/);
assert.match(pipelines, /transports\[id\]\.build\(ray, \{ maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, glassSkyStage, globalRelief, cooperativeAtmosphere, cloudTransport: bank.cloudTransport, proPrimarySkyMiss, reliefDirectionalBounds,\s*solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false,\s*reliefSourceCapability: bank.reliefSourceCapability,\s*globalSupportStep: globalSupportStep && pointSampleFusion && bank\.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false,\s*pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false \}\)/);
  assert.match(pipelines, /buildRayPassWGSL\(ray, effectivePass, \{\s*maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, globalRelief,/);
  const app = read('env/browser/app.js');
  const expression = app.match(/lineLighting: (rocketMission \|\| sceneObjects\.some\([^\n]+\)),/);
  assert.ok(expression, 'app derives capability from scene object types');
  const capability = new Function('sceneObjects', 'rocketMission=false', `return ${expression[1]};`);
  assert.equal(capability([]), false);
  assert.equal(capability([{ type: 'sphere' }]), false);
  assert.equal(capability([{ type: 'sphere' }, { type: 'lineLight' }]), true);
  assert.equal(capability([], true), true, 'dynamic rocket exhaust is admitted even before ignition');
});

function sceneHost(lineLighting) {
  const events = [];
  const start = host.indexOf('      setScene(scene) {');
  const end = host.indexOf('      beginFrame(nextFrame) {', start);
  assert.ok(start > 0 && end > start);
  const context = {
    disposed: false, encoder: {}, frame: { characterShadow: 'untouched' }, lineLighting,
    opticalFrameInput: null, opticalViewTicket: null, opticalScenePublished: false,
    refitEnabled: true, refitFailure: null, refitPending: false, refitPublication: null,
    refitStatusMonitor: {},
    refitPass: {
      invalidateOutput: () => events.push('cpu:invalidate'),
      encode: () => { events.push('gpu:refit'); return {}; },
      observeStatus: () => events.push('gpu:observe'),
    },
    sceneBuffers: {
      getCharacterShadowRefitOutput: () => { events.push('output'); return { outputBuffer: {} }; },
      setScene: (_frame, _scene, plan) => events.push(['upload', plan]),
    },
  };
  const api = vm.runInNewContext(`({${host.slice(start, end)}})`, context);
  return { api, context, events };
}

test('actual setScene rejects nonzero counts before frame mutation, CPU/GPU refit, or upload', () => {
  for (const lineLightCount of [1, 2, -1, NaN, '0', '1', false]) {
    for (const producer of [{ characterShadowBvh: {} }, { characterShadowGpu: { plan: {} } }, {}]) {
      const { api, context, events } = sceneHost(false);
      assert.throws(() => api.setScene({ lineLightCount, ...producer }), /requires line lighting/);
      assert.deepEqual(events, []);
      assert.equal(context.frame.characterShadow, 'untouched');
      assert.equal(context.refitPending, false);
      assert.equal(context.refitPublication, null);
    }
  }
});

test('actual setScene allows zero/missing/nullish counts and enabled line lighting through real method', () => {
  for (const lineLighting of [false, true]) {
    for (const counts of [{}, { lineLightCount: 0 }, { lineLightCount: undefined }, { lineLightCount: null },
      ...(lineLighting ? [{ lineLightCount: 2 }] : [])]) {
      for (const mode of ['none', 'cpu', 'gpu']) {
        const { api, context, events } = sceneHost(lineLighting);
        const plan = {};
        const producer = mode === 'cpu' ? { characterShadowBvh: {} }
          : mode === 'gpu' ? { characterShadowGpu: { plan } } : {};
        api.setScene({ ...counts, ...producer });
        assert.equal(context.frame.characterShadow, null);
        assert.deepEqual(events, mode === 'cpu' ? ['output', 'cpu:invalidate', ['upload', null]]
          : mode === 'gpu' ? ['output', 'gpu:refit', 'gpu:observe', ['upload', plan]] : [['upload', null]]);
      }
    }
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('affected false stage modules validate with actual Naga, not GPU/visual/performance acceptance', {
  skip: !validator,
}, () => {
  assert.ok(existsSync(validator), 'AIR_WGSL_VALIDATOR must point to an existing validator');
  let checked = 0;
  // Only compile modules changed by this capability, not unaffected graph stages.
  for (const [kind, { full, reduced }] of graphs) {
    for (const [file, code] of Object.entries(reduced.files)) {
      if (code === full.files[file]) continue;
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${kind}/${file}: ${result.stderr}${result.stdout}`);
      checked++;
    }
  }
  assert.ok(checked >= 3, 'each affected transport compiled');
});
