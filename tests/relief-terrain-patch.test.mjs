import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createReliefTerrainPatch } from '../engine/terrain/relief-terrain-patch.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createEngineVmHost, loadEngineScripts, loadTerrainEngine } from '../native/tools/earth-terrain-assets.mjs';

function ports({ pointField = false, stopAt, failAt } = {}) {
  const controller = new AbortController();
  const reason = new Error('terrain cancelled');
  const failure = new Error('terrain factory failed');
  const calls = [];
  const factory = { mesh: {} }, encoded = { buffer: new ArrayBuffer(8) };
  const manifest = {}, patch = {}, body = {};
  const relief = { pointField, sampleHeight(lat, lon) {
    assert.equal(this, relief);
    return lat + lon;
  } };
  const step = name => {
    calls.push(name);
    if (failAt === name) throw failure;
    if (stopAt === name) controller.abort(reason);
  };
  const apis = {
    EngineWorld: {},
    EngineTerrainHeightGrid: {
      EGM2008_VERTICAL_DATUM: {},
      async createGeographicPatchAsync(options) {
        step('build');
        assert.equal(this, apis.EngineTerrainHeightGrid);
        assert.equal(options.world, apis.EngineWorld);
        assert.equal(options.body, body);
        assert.equal(options.signal, controller.signal);
        assert.equal(options.verticalDatum, this.EGM2008_VERTICAL_DATUM);
        assert.equal(options.sampleHeight(2, 3), 5);
        apis.options = options;
        return factory;
      },
      encodeMeshBinary(mesh) { step('encode'); assert.equal(mesh, factory.mesh); return encoded; },
    },
    EngineTerrainRegionalStream: { buildManifest(f, e, b, h) {
      step('manifest');
      assert.equal(f, factory); assert.equal(e, encoded); assert.equal(b, body);
      assert.equal(h, apis.EngineTerrainHeightGrid);
      return manifest;
    } },
    EngineTerrainRuntimePatch: { load(m, buffer, options) {
      step('load');
      assert.equal(m, manifest); assert.equal(buffer, encoded.buffer);
      assert.equal(options.heightGrid, apis.EngineTerrainHeightGrid);
      return patch;
    } },
  };
  return { apis, body, relief, patch, calls, controller, reason, failure,
    request: { apis, body, relief, lat: 23, lon: 0, signal: controller.signal } };
}

test('factory ports retain identity, sampler receiver, defaults and explicit geometry policy', async () => {
  for (const pointField of [false, true]) {
    const p = ports({ pointField });
    assert.equal(await createReliefTerrainPatch(p.request), p.patch);
    assert.equal(p.apis.options.halfExtent, 512);
    assert.equal(p.apis.options.spacing, pointField ? 4 : 16);
    assert.equal(p.apis.options.lat, 23);
    assert.equal(p.apis.options.lon, 0);
    assert.deepEqual(p.calls, ['build', 'encode', 'manifest', 'load']);
  }
  const p = ports({ pointField: true });
  await createReliefTerrainPatch({ ...p.request, halfExtent: 128, spacing: 2 });
  assert.equal(p.apis.options.halfExtent, 128);
  assert.equal(p.apis.options.spacing, 2);
});

test('invalid API ports fail before building', async () => {
  await assert.rejects(createReliefTerrainPatch(), TypeError);
  for (const key of ['EngineWorld', 'EngineTerrainHeightGrid', 'EngineTerrainRegionalStream', 'EngineTerrainRuntimePatch']) {
    const p = ports(); delete p.apis[key];
    await assert.rejects(createReliefTerrainPatch(p.request), TypeError);
    assert.deepEqual(p.calls, []);
  }
  const p = ports();
  await assert.rejects(createReliefTerrainPatch({ ...p.request, relief: {} }), TypeError);
  await assert.rejects(createReliefTerrainPatch({ ...p.request, signal: {} }), TypeError);
  assert.deepEqual(p.calls, []);
});

test('cancellation rejects before build, after async build and before returning loaded patch', async () => {
  for (const stopAt of ['before', 'build', 'load']) {
    const p = ports({ stopAt });
    if (stopAt === 'before') p.controller.abort(p.reason);
    await assert.rejects(createReliefTerrainPatch(p.request), error => error === p.reason);
    assert.deepEqual(p.calls, stopAt === 'before' ? [] : stopAt === 'build'
      ? ['build'] : ['build', 'encode', 'manifest', 'load']);
  }
});

test('factory, encoding, manifest and runtime failures propagate without later calls', async () => {
  const stages = ['build', 'encode', 'manifest', 'load'];
  for (const failAt of stages) {
    const p = ports({ failAt });
    await assert.rejects(createReliefTerrainPatch(p.request), error => error === p.failure);
    assert.deepEqual(p.calls, stages.slice(0, stages.indexOf(failAt) + 1));
  }
});

test('real ETOPO asset and production APIs reproduce the previous construction sequence', async t => {
  const asset = new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url);
  if (!existsSync(asset)) { t.skip('Permanent ETOPO overview asset absent'); return; }
  const { context, window: apis } = createEngineVmHost();
  loadEngineScripts(context, ['world.js']);
  loadTerrainEngine(context);
  loadEngineScripts(context, ['terrain/regional-stream.js']);
  const relief = decodeGlobalRelief(readFileSync(asset));
  const body = { center: { x: 0, y: 0, z: 0 }, radius: 6371000 };
  const request = { apis, body, relief, lat: 23, lon: 0 };
  const patch = await createReliefTerrainPatch(request);
  const h = apis.EngineTerrainHeightGrid;
  const factory = await h.createGeographicPatchAsync({ world: apis.EngineWorld, body,
    lat: 23, lon: 0, halfExtent: 512, spacing: 16,
    verticalDatum: h.EGM2008_VERTICAL_DATUM,
    sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon) });
  const encoded = h.encodeMeshBinary(factory.mesh);
  const previous = apis.EngineTerrainRuntimePatch.load(
    apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h),
    encoded.buffer, { heightGrid: h });
  assert.deepEqual(patch.mesh.positions, previous.mesh.positions);
  assert.deepEqual(patch.mesh.indices, previous.mesh.indices);
  assert.deepEqual(patch.mesh.normals, previous.mesh.normals);
  for (const [x, z] of [[0, 0], [5.5, -20], [-511, 511]]) {
    assert.deepEqual(patch.queryLocal(x, z), previous.queryLocal(x, z));
    assert.ok(Number.isFinite(patch.queryLocal(x, z).height));
  }
  assert.equal(patch.queryLocal(513, 0), null);
});

test('browser adapter exposes the identical production helper', async () => {
  const adapter = await import('../env/browser/global-relief.mjs');
  assert.equal(adapter.createReliefTerrainPatch, createReliefTerrainPatch);
  const source = readFileSync(new URL('../env/browser/global-relief.mjs', import.meta.url), 'utf8');
  assert.match(source, /createTerrainPatch: createReliefTerrainPatch/);
});
