import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import * as planet from '../engine/terrain/planet-relief-stream.mjs';
import * as fine from '../engine/terrain/fine-relief-loader.mjs';
import * as point from '../engine/terrain/point-relief-loader.mjs';
import { fineReliefPlan } from '../engine/terrain/fine-relief.mjs';

const entries = ['engine/terrain/planet-relief-stream.mjs',
  'engine/terrain/fine-relief-loader.mjs', 'engine/terrain/point-relief-loader.mjs'];
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function importClosure(roots) {
  const seen = new Set(), pending = [...roots];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of read(file).matchAll(/(?:from\s*|import\s*\(\s*|import\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      assert.ok(specifier.startsWith('.'), `Unexpected external import in ${file}: ${specifier}`);
      pending.push(posix.normalize(posix.join(posix.dirname(file), specifier)));
    }
  }
  return seen;
}

test('terrain loaders import directly in fresh Node without browser globals or IO', () => {
  const urls = entries.map(file => new URL(`../${file}`, import.meta.url).href);
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    for (const name of ['window', 'document', 'navigator']) {
      Object.defineProperty(globalThis, name, { configurable: true,
        get() { throw Error('Browser global accessed: ' + name); } });
    }
    globalThis.fetch = () => { throw Error('Import attempted IO'); };
    const [planet, fine, point] = await Promise.all(${JSON.stringify(urls)}.map(url => import(url)));
    for (const value of [planet.loadGlobalRelief, planet.createPlanetReliefStream,
      planet.createPlanetCameraRelief, fine.loadFineRelief, fine.createFineReliefLoader,
      point.createPointReliefLoader, point.readPointReliefResponse]) {
      assert.equal(typeof value, 'function');
    }
  `], { encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('browser compatibility reexports retain shared loader function identity', async () => {
  const browserPlanet = await import('../env/browser/global-relief.mjs');
  const browserFine = await import('../env/browser/fine-relief.mjs');
  const browserPoint = await import('../env/browser/point-relief.mjs');
  for (const name of ['loadGlobalRelief', 'createPlanetCameraRelief']) {
    assert.equal(browserPlanet[name], planet[name], name);
  }
  for (const name of ['loadFineRelief', 'createFineReliefLoader']) {
    assert.equal(browserFine[name], fine[name], name);
  }
  for (const name of ['createPointReliefLoader', 'readPointReliefResponse']) {
    assert.equal(browserPoint[name], point[name], name);
  }
});

test('shared terrain stream fails closed before accessing APIs when host port is missing or invalid', () => {
  for (const createTerrainStream of [undefined, null, {}, true]) {
    assert.throws(() => planet.createPlanetReliefStream({ createTerrainStream,
      apis: new Proxy({}, { get() { throw Error('Read APIs before validating host port'); } }) }),
    /terrain-stream host port required/);
  }
});

function fixture(createTerrainStream) {
  const body = { radius: 6371000 }, packet = new Float32Array([7, 11]);
  const overview = { sampleHeight: (lat, lon) => lat + lon, gpuPacket(radius) {
    assert.equal(radius, body.radius); return packet;
  } };
  const initialStream = { disposed: 0, dispose() { this.disposed++; } };
  const initial = { patch: { grid: { halfExtent: 32, spacing: 8 } }, stream: initialStream,
    payload: { overview, relief: { detail: fineReliefPlan(46.5, 9.5) } } };
  const mesh = {}, encoded = new Uint8Array([1, 2, 3]), manifest = {}, factory = { mesh };
  const patch = { queryWorld: () => true }, world = {}, calls = [];
  const fetch = () => { assert.fail('Synthetic polar request must not fetch assets'); };
  const crypto = { subtle: { digest() { assert.fail('No asset hashing expected'); } } };
  const apis = { EngineWorld: world,
    EngineTerrainHeightGrid: { EGM2008_VERTICAL_DATUM: 'fixture-EGM2008',
      async createGeographicPatchAsync(options) {
        calls.push('mesh');
        assert.equal(options.world, world); assert.equal(options.body, body);
        assert.equal(options.lat, 85); assert.equal(options.lon, 12);
        assert.equal(options.halfExtent, 32); assert.equal(options.spacing, 8);
        assert.equal(options.verticalDatum, 'fixture-EGM2008');
        assert.equal(options.sampleHeight(85, 12), 97);
        assert.equal(options.signal.aborted, false);
        return factory;
      },
      encodeMeshBinary(value) { assert.equal(value, mesh); return encoded; } },
    EngineTerrainRegionalStream: { buildManifest(value, bytes, selectedBody, heightGrid) {
      assert.equal(value, factory); assert.equal(bytes, encoded);
      assert.equal(selectedBody, body); assert.equal(heightGrid, apis.EngineTerrainHeightGrid);
      return manifest;
    } },
    EngineTerrainRuntimePatch: { load(value, buffer, options) {
      assert.equal(value, manifest); assert.equal(buffer, encoded.buffer);
      assert.equal(options.heightGrid, apis.EngineTerrainHeightGrid); return patch;
    } },
    get EngineBrowserTerrainStream() { assert.fail('Shared engine must not select a browser adapter'); } };
  const options = { apis, body, initial, fetch, crypto, createTerrainStream };
  const residency = planet.createPlanetReliefStream(options);
  return { ...options, residency, overview, packet, patch, calls, initialStream };
}

async function settle(residency) {
  for (let i = 0; i < 32 && residency.stats().loadingKey !== null; i++) await Promise.resolve();
  assert.equal(residency.stats().loadingKey, null, 'Synthetic request settled within microtask budget');
}

test('injected host factory receives shared field and patch, stages before publication and owns cleanup', async t => {
  let request;
  const customStream = { disposed: 0, dispose() { this.disposed++; } };
  const f = fixture(async options => { request = options; return customStream; });
  t.after(() => f.residency.dispose());
  assert.equal(f.residency.request({ lat: 85, lon: 12 }), 'loading');
  await settle(f.residency);
  assert.equal(f.residency.stats().error, null);
  assert.equal(f.residency.stats().readyKey, 'overview');
  assert.deepEqual(f.calls, ['mesh']);
  assert.deepEqual(Object.keys(request).sort(), ['apis', 'body', 'crypto', 'fetch', 'globalRelief', 'initialPatch']);
  for (const key of ['apis', 'body', 'fetch', 'crypto']) assert.equal(request[key], f[key], key);
  assert.equal(request.globalRelief, f.overview); assert.equal(request.initialPatch, f.patch);
  assert.equal(f.initialStream.disposed, 0, 'Live generation remains until publication');
  let published;
  assert.equal(f.residency.publish({ physicsArgs: { terrainPatch: f.initial.patch },
    requiredPoints: [{}], renderOrigin: {},
    validatePatch(value) { assert.equal(value, f.patch); },
    prepareGpu(value) {
      assert.equal(value, f.packet);
      return { commit() { f.calls.push('gpu'); }, dispose() {} };
    },
    adapter: { prepareTerrainPatch({ terrainPatch }) {
      assert.equal(terrainPatch, f.patch);
      return { commit() { f.calls.push('physics'); }, dispose() {} };
    } }, onPublish(value) { published = value; f.calls.push('publish'); } }), true);
  assert.equal(published.stream, customStream); assert.equal(published.payload.relief, f.overview);
  assert.equal(published.payload.overview, f.overview); assert.equal(published.payload.packet, f.packet);
  assert.equal(published.payload.sourceNotice, null); assert.ok(Object.isFrozen(published.payload));
  assert.deepEqual(f.calls, ['mesh', 'physics', 'gpu', 'publish']);
  assert.equal(f.initialStream.disposed, 1); assert.equal(customStream.disposed, 0);
  f.residency.dispose(); f.residency.dispose();
  assert.equal(customStream.disposed, 1, 'Custom stream disposed exactly once');
});

test('host factory rejection retains the live generation and never stages a candidate', async t => {
  let calls = 0;
  const f = fixture(async () => { calls++; throw Error('Synthetic host failure'); });
  t.after(() => f.residency.dispose());
  f.residency.request({ lat: 85, lon: 12 }); await settle(f.residency);
  assert.equal(calls, 1); assert.equal(f.residency.stats().readyKey, null);
  assert.equal(f.residency.stats().currentKey, '37/8');
  assert.match(f.residency.stats().error, /Synthetic host failure/);
  assert.equal(f.initialStream.disposed, 0);
  assert.equal(f.residency.publish({}), false);
  assert.equal(f.residency.request({ lat: 85, lon: 12 }), 'failed');
  assert.equal(calls, 1, 'No implicit host retry');
});

test('transitive shared imports stay in engine and QA overlay lists the complete new closure', () => {
  const closure = importClosure(entries);
  for (const file of closure) assert.ok(file.startsWith('engine/'), `Host dependency leaked into engine: ${file}`);
  const staged = new Set(Array.from(read('tools/stage-relief-qa.mjs')
    .matchAll(/['"]((?:engine|env)\/[^'"]+\.[mc]?js)['"]/g), match => match[1]));
  const browserEntries = ['env/browser/global-relief.mjs', 'env/browser/fine-relief.mjs',
    'env/browser/point-relief.mjs'];
  const browserClosure = importClosure(browserEntries);
  for (const file of ['fine-parent-representation.mjs', 'fine-relief-layout.mjs',
    'fine-parent-trace-contract.mjs', 'fine-parent-trace-bounds.mjs']) {
    assert.ok(browserClosure.has(`engine/terrain/${file}`), `Missing fine parent dependency: ${file}`);
  }
  for (const file of browserClosure) {
    assert.ok(staged.has(file), `QA overlay missing transitive source: ${file}`);
  }
  for (const file of entries) assert.ok(closure.has(file) && staged.has(file), file);
});
