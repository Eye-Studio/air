import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('glass');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, cloudTransport: false, lineLighting: false };
const full = id => manifest.buildRayPassWGSL(ray, id, { ...params, pruneStageFunctions: false });
const policy = 'fn globalReliefEnabled() -> bool {\n  return globalReliefHeaderOk();\n}';
const cachedPolicy = 'fn globalReliefEnabled() -> bool {\n  return skyFrameData.visibility.z > 0.5;\n}';
const uniform = '@group(0) @binding(19) var<uniform> skyFrameData: SkyFrame;';
const frame = ray.createSkyFrameStructWGSL() + '\n' + uniform + '\n';
const body = (source, name) => builder.functionRange(source, name).text;

test('relief certificate is opt-in, strict boolean, and default producer bytes stay identical', () => {
  const base = full('direct');
  const original = ray.createSkyFrameProducerWGSL(base);
  assert.equal(ray.createSkyFrameProducerWGSL(base, {}), original);
  assert.equal(ray.createSkyFrameProducerWGSL(base, { reliefFrame: false }), original);
  const enabled = ray.createSkyFrameProducerWGSL(base, { reliefFrame: true });
  assert.equal(enabled.replace('select(0.0, 1.0, globalReliefHeaderOk())', '0.0'), original);
  assert.match(enabled, /visibility = vec4f\(cameraVisibility, sceneVisibility, select\(0.0, 1.0, globalReliefHeaderOk\(\)\), 0.0\)/);
  assert.equal(body(enabled, 'globalReliefHeaderOk'), body(base, 'globalReliefHeaderOk'));
  assert.doesNotMatch(enabled, /@binding\(19\)|var<private>/);
  for (const value of [null, 0, 1, 'true', [], {}]) {
    assert.throws(() => ray.createSkyFrameProducerWGSL(base, { reliefFrame: value }), /boolean/);
  }
  assert.equal(full('direct'), base);
});

test('certificate producer fails closed without complete canonical relief source/header', () => {
  const base = full('direct');
  const create = source => ray.createSkyFrameProducerWGSL(source, { reliefFrame: true });
  assert.throws(() => create(manifest.buildRayPassWGSL(ray, 'direct', {
    ...params, globalRelief: false, pruneStageFunctions: false,
  })), /canonical/);
  for (const [before, after] of [
    ['return globalReliefHeaderOk();', 'return true;'],
    ['version != 4.0', 'version != 5.0'],
    ['GLOBAL_RELIEF_HDR: i32 = 16', 'GLOBAL_RELIEF_HDR: i32 = 15'],
    ['@binding(18)', '@binding(17)'],
    ['return idx >= 0', 'return idx > 0'],
  ]) {
    assert.notEqual(base.replace(before, after), base);
    assert.throws(() => create(base.replace(before, after)), /canonical|policy/);
  }
  assert.throws(() => create(base + '\n' + body(base, 'globalReliefHeaderOk')), /one globalReliefHeaderOk/);
  assert.throws(() => create(base + '\n@group(2) @binding(0) var<storage> occupied: f32;'), /collision/);
});

test('consumer injects only canonical uniform and exact wrapper, preserving all relief queries', () => {
  const source = full('trace');
  const actual = ray.createReliefFrameConsumerWGSL(source);
  assert.equal(actual, frame + source.replace(policy, cachedPolicy));
  for (const match of source.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (match[1] !== 'globalReliefEnabled') assert.equal(body(actual, match[1]), body(source, match[1]), match[1]);
  }
  assert.equal(body(actual, 'globalReliefHeaderOk'), body(source, 'globalReliefHeaderOk'));
  const selected = builder.selectStageModuleSource(actual, 'traceMain');
  assert.doesNotMatch(selected, /fn globalReliefHeaderOk\(/);
  assert.match(selected, /fn intersectGlobalReliefDistance\(/);
  assert.match(selected, /return skyFrameData.visibility.z > 0.5/);
});

test('consumer reuses sky consumer declarations exactly once and composes with sky-view LUT', () => {
  for (const skyViewLut of [false, true]) {
    const source = manifest.buildRayPassWGSL(ray, 'direct', {
      ...params, skyFrame: true, skyViewLut, pruneStageFunctions: false,
    });
    const actual = ray.createReliefFrameConsumerWGSL(source);
    assert.equal(actual, source.replace(policy, cachedPolicy));
    assert.equal(actual.split('struct SkyFrame {').length, 2);
    assert.equal(actual.split(uniform).length, 2);
    assert.match(actual, /skyFrameData.visibility.x \* skyFrameData.visibility.y/);
    assert.throws(() => ray.createReliefFrameConsumerWGSL(actual), /policy changed/);
  }
});

test('non-query modules remain byte-identical, including no-relief and comment-only sources', () => {
  for (const source of ['', '// fn globalReliefEnabled() -> bool {}',
    '/* fn globalReliefEnabled() -> bool {} */',
    manifest.buildRayPassWGSL(ray, 'trace', { ...params, globalRelief: false }),
    ...['resolve', 'output', 'outputDof'].map(id => manifest.buildRayPassWGSL(ray, id, params))]) {
    assert.doesNotMatch(source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''), /fn globalReliefEnabled/);
    assert.equal(ray.createReliefFrameConsumerWGSL(source), source);
  }
  for (const source of [null, undefined, 1, {}]) {
    assert.throws(() => ray.createReliefFrameConsumerWGSL(source), /source required/);
  }
});

test('consumer rejects wrapper drift, duplication, partial frame declarations and binding/name collisions', () => {
  const source = full('trace');
  for (const altered of [
    source.replace(policy, policy.replace('globalReliefHeaderOk()', 'true')),
    source.replace(policy, policy.replace(' -> bool', '->bool')),
    source.replace(policy, policy.replace('return', '/* drift */ return')),
    source + '\n' + policy,
  ]) assert.throws(() => ray.createReliefFrameConsumerWGSL(altered), /policy changed|one globalReliefEnabled/);
  for (const collision of [
    ray.createSkyFrameStructWGSL(), uniform, frame + frame,
    '@group ( 0 ) @binding ( 19 ) var<uniform> occupied: vec4f;',
    '@binding(19) @group(0) var<uniform> occupied: vec4f;',
    'struct SkyFrame { changed: vec4f, }',
    'fn skyFrameData() {}', 'const skyFrameOutput = 1u;', 'fn skyFrameMain() {}',
    frame + '\nvar<private> skyFrameData: f32;',
    frame + '\n@group(0) @binding(19) var<uniform> occupied: vec4f;',
  ]) assert.throws(() => ray.createReliefFrameConsumerWGSL(source + '\n' + collision), /collision/);
});

function consumerModules() {
  const modules = [];
  for (const cloudTransport of [false, true]) {
    const options = { ...params, cloudTransport, skyFrame: true };
    for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
      const graph = manifest['build' + family + 'TransportWGSL'](ray, options);
      for (const [name, source] of Object.entries(graph.files)) modules.push([family + '/' + name, source]);
    }
    for (const id of ['trace', 'resolve', 'indirect', 'atmosphere', 'output', 'outputDof']) {
      modules.push([id, manifest.buildRayPassWGSL(ray, id, options)]);
    }
  }
  return modules;
}

test('all clear/cloud staged and single-pass consumers compose without changing other functions', () => {
  let queries = 0, unchanged = 0;
  for (const [name, source] of consumerModules()) {
    const actual = ray.createReliefFrameConsumerWGSL(source);
    if (source.includes(policy)) {
      queries++;
      assert.match(actual, /skyFrameData.visibility.z > 0.5/, name);
      assert.equal(actual.replace(cachedPolicy, policy).replace(frame, ''), source.replace(frame, ''), name);
      const entry = [...actual.matchAll(/@compute[\s\S]*?\bfn\s+(\w+)\s*\(/g)];
      assert.equal(entry.length, 1, name);
      const selected = builder.selectStageModuleSource(actual, entry[0][1]);
      assert.doesNotMatch(selected, /fn globalReliefHeaderOk\(/, name);
    } else {
      unchanged++;
      assert.equal(actual, source, name);
    }
  }
  assert.ok(queries > 0 && unchanged > 0);
});

test('actual opt-in producer and composed consumers pass Naga, not GPU/image validation', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  const validate = (name, source) => {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: source, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(result.status, 0, name + ': ' + (result.error || result.stderr));
  };
  validate('producer', ray.createSkyFrameProducerWGSL(full('direct'), { reliefFrame: true }));
  for (const [name, source] of consumerModules()) validate(name, ray.createReliefFrameConsumerWGSL(source));
});
