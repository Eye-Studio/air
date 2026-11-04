import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const host = process.env.AIR_WGSL_VALIDATE;
const options = { skip: !host && 'Set AIR_WGSL_VALIDATE to an explicit Naga host; no GPU evidence' };
const minimal = '@compute @workgroup_size(1) fn main() {}';

function run(source, args = ['--reflect']) {
  const result = spawnSync(host, args, { input: source, encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  return result;
}

function reflect(source) {
  const result = run(source);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const document = JSON.parse(result.stdout);
  assert.equal(document.schemaVersion, 1);
  assert.ok(Array.isArray(document.entryPoints));
  for (const entry of document.entryPoints) {
    assert.equal(typeof entry.name, 'string');
    assert.ok(['compute', 'vertex', 'fragment'].includes(entry.stage));
    assert.equal(entry.workgroupSize.length, 3);
    assert.ok(entry.workgroupSize.every(Number.isInteger));
    assert.ok(Array.isArray(entry.resources));
    const keys = entry.resources.map(resource => [resource.group, resource.binding]);
    assert.deepEqual(keys, [...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    for (const resource of entry.resources) {
      assert.equal(typeof resource.name, 'string');
      assert.ok(Number.isInteger(resource.group) && resource.group >= 0);
      assert.ok(Number.isInteger(resource.binding) && resource.binding >= 0);
      for (const field of ['addressSpace', 'type']) {
        assert.equal(typeof resource[field], 'string');
        assert.ok(resource[field].length > 0);
      }
      assert.deepEqual(Object.keys(resource.usage).sort(), ['atomic', 'query', 'read', 'write']);
      for (const flag of Object.values(resource.usage)) assert.equal(typeof flag, 'boolean');
    }
  }
  return document;
}

test('reflection excludes unused and unbound globals, follows helpers and sorts bindings', options, () => {
  const source = `
    @group(2) @binding(1) var<storage, read> high: array<u32>;
    @group(0) @binding(7) var<storage, read> low: array<u32>;
    @group(0) @binding(2) var<storage, read> unused: array<u32>;
    var<private> scratch: u32;
    fn leaf() -> u32 { return high[0] + low[0]; }
    fn helper() -> u32 { return leaf(); }
    @compute @workgroup_size(4, 2, 1) fn main() { scratch = helper(); }
  `;
  const first = reflect(source);
  assert.deepEqual(reflect(source), first, 'reflection must be deterministic');
  assert.equal(first.entryPoints.length, 1);
  const entry = first.entryPoints[0];
  assert.equal(entry.name, 'main');
  assert.equal(entry.stage, 'compute');
  assert.deepEqual(entry.workgroupSize, [4, 2, 1]);
  assert.deepEqual(entry.resources.map(r => [r.name, r.group, r.binding]), [
    ['low', 0, 7], ['high', 2, 1],
  ]);
  for (const resource of entry.resources) {
    assert.deepEqual(resource.usage, { read: true, write: false, query: false, atomic: false });
  }
});

test('reflection keeps distinct per-entry closures across compute, vertex and fragment stages', options, () => {
  const document = reflect(`
    @group(0) @binding(0) var<uniform> commonValue: vec4f;
    @group(0) @binding(1) var<uniform> fragmentOnly: vec4f;
    @group(0) @binding(2) var<storage, read_write> output: array<u32>;
    fn sharedValue() -> vec4f { return commonValue; }
    @vertex fn vertexMain() -> @builtin(position) vec4f { return sharedValue(); }
    @fragment fn fragmentMain() -> @location(0) vec4f { return fragmentOnly + sharedValue(); }
    @compute @workgroup_size(8) fn computeMain() { output[0] = 1u; }
  `);
  assert.equal(document.entryPoints.length, 3);
  const entries = Object.fromEntries(document.entryPoints.map(e => [e.name, e]));
  for (const [name, stage, names] of [
    ['vertexMain', 'vertex', ['commonValue']],
    ['fragmentMain', 'fragment', ['commonValue', 'fragmentOnly']],
    ['computeMain', 'compute', ['output']],
  ]) {
    assert.equal(entries[name].stage, stage);
    assert.deepEqual(entries[name].resources.map(r => r.name), names);
  }
  assert.deepEqual(entries.computeMain.workgroupSize, [8, 1, 1]);
});

test('reflection distinguishes storage writes, texture reads/stores/queries and atomics', options, () => {
  const document = reflect(`
    @group(0) @binding(0) var<storage, read_write> output: array<u32>;
    @group(0) @binding(1) var queried: texture_2d<f32>;
    @group(0) @binding(2) var sampled: texture_2d<f32>;
    @group(0) @binding(3) var destination: texture_storage_2d<rgba8unorm, write>;
    @group(0) @binding(4) var<storage, read_write> counter: atomic<u32>;
    @compute @workgroup_size(1) fn main() {
      output[0] = textureDimensions(queried).x;
      textureStore(destination, vec2i(0), textureLoad(sampled, vec2i(0), 0));
      let previous = atomicAdd(&counter, 1u);
    }
  `);
  const resources = Object.fromEntries(document.entryPoints[0].resources.map(r => [r.name, r]));
  assert.deepEqual(Object.keys(resources), ['output', 'queried', 'sampled', 'destination', 'counter']);
  assert.deepEqual(resources.output.usage, { read: false, write: true, query: false, atomic: false });
  assert.deepEqual(resources.queried.usage, { read: false, write: false, query: true, atomic: false });
  assert.deepEqual(resources.sampled.usage, { read: true, write: false, query: false, atomic: false });
  assert.deepEqual(resources.destination.usage, { read: false, write: true, query: false, atomic: false });
  // Naga 24 records buffer atomics as READ|WRITE; ATOMIC is image-atomic usage.
  assert.deepEqual(resources.counter.usage, { read: true, write: true, query: false, atomic: false });
});

test('reflection accepts an entry point with no bound resources', options, () => {
  assert.deepEqual(reflect(minimal).entryPoints, [
    { name: 'main', stage: 'compute', workgroupSize: [1, 1, 1], resources: [] },
  ]);
});

test('reflection rejects WGSL parse and validation errors without success JSON', options, () => {
  for (const source of [
    'this is not WGSL',
    '@compute @workgroup_size(1) fn main() { var value: u32 = true; }',
    '@compute @workgroup_size(1) fn main() { discard; }',
  ]) {
    const result = run(source);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /"schemaVersion"|PASS Naga/);
    assert.ok(result.stderr.trim(), 'rejection must include a diagnostic');
  }
});

test('default validator invocation preserves the existing PASS output', options, () => {
  const result = run(minimal, []);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout.trim(), 'PASS Naga; no GPU pipeline or dispatch executed');
});

test('validator rejects unknown CLI options instead of silently validating', options, () => {
  for (const args of [['--unknown'], ['--reflect', '--unknown']]) {
    const result = run(minimal, args);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /PASS Naga|"schemaVersion"/);
    assert.ok(result.stderr.trim(), 'unknown option must include a diagnostic');
  }
});
