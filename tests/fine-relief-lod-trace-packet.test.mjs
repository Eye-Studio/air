import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineReliefLodTracePacket } from '../engine/terrain/fine-relief-lod-trace-packet.mjs';
import { createFineReliefRenderLod, createFineReliefLodSamplingPacket, fineReliefLodTraceBounds }
  from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

const R = 6371000;
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
let pending;
function fixture() {
  return pending ??= (async () => {
    const plan = fineReliefPlan(46, 9);
    const base = decodeGlobalRelief(encodeGlobalRelief(16, 8,
      Float32Array.from({ length: 128 }, (_, i) => i % 2 ? 10000 : -12000)));
    const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
      values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, i) => {
        const gx = x * 300 + i % TILE_SIZE - 1, gy = y * 300 + Math.floor(i / TILE_SIZE) - 1;
        return 1700 * Math.sin(gx / 27) + 900 * Math.cos(gy / 31);
      }) }));
    const canonical = createFineRelief(base, tiles, { ...plan, radius: R });
    const original = canonical.gpuPacket(R), raw = original.slice(original[9]);
    const levels = [];
    for (const levelIndex of [0, 3, 10]) {
      const encoded = await createReliefLodAsset({ width: FINE_SIZE, height: FINE_SIZE, heights: raw }, { levelIndex });
      const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
      levels.push({ asset, render: await createFineReliefRenderLod(canonical, asset) });
    }
    return { base, tiles, plan, canonical, original, levels };
  })();
}

// Independent numeric-neighbor oracle, not the packet's bit-stepping algorithm.
function spacing(x) {
  return Math.max(2 ** -149, 2 ** (Math.floor(Math.log2(Math.abs(x))) - 23));
}
function checkOutward(actual, ideal, up) {
  assert.ok(up ? actual >= ideal : actual <= ideal, `${actual} does not enclose ${ideal}`);
  assert.ok(Math.abs(actual - ideal) <= spacing(ideal), 'must be at most one F32 step outward');
  assert.equal(actual, Math.fround(actual));
}

test('owned trace packet is frozen, cached, explicitly unadmitted and identity-bearing', async () => {
  for (const { render } of (await fixture()).levels) {
    const p = createFineReliefLodTracePacket(render);
    assert.ok(Object.isFrozen(p));
    assert.equal(p, createFineReliefLodTracePacket(render));
    assert.equal(p.abi, 'air-fine-lod-trace-experiment-v1');
    for (const key of ['runtimeAdmitted', 'rootAdmitted', 'gpuErrorCertified']) assert.equal(p[key], false);
    for (const key of ['canonicalPacketSha256', 'artifactSha256', 'sourceGeneration', 'levelIndex']) {
      assert.equal(p[key], render[key]);
    }
    assert.equal('gpuPacket' in p, false);
    assert.throws(() => { p.rootAdmitted = true; }, TypeError);
  }
});

test('sampling bytes remain exactly disabled v5, with no production packet changes', async () => {
  const f = await fixture();
  for (const { render } of f.levels) {
    const before = createFineReliefLodSamplingPacket(render).words;
    const actual = createFineReliefLodTracePacket(render).words;
    assert.deepEqual(bytes(actual), bytes(before));
    assert.equal(actual[0], 5);
    for (const i of [1, 4, 5, 6]) assert.equal(actual[i], 0);
    assert.deepEqual(bytes(createFineReliefLodSamplingPacket(render).words), bytes(before));
  }
  assert.deepEqual(bytes(f.canonical.gpuPacket(R)), bytes(f.original));
});

test('separate config encloses bounds outward, preserves exact slots and reserves eight zeros', async () => {
  for (const { render } of (await fixture()).levels) {
    const p = createFineReliefLodTracePacket(render), c = p.config, b = fineReliefLodTraceBounds(render);
    assert.ok(c instanceof Float32Array);
    assert.equal(c.length, 16);
    assert.equal(c[0], 1); assert.equal(c[1], R); assert.equal(c[6], render.levelIndex);
    for (const [i, ideal, up] of [[2, b.minimumHeightM, false], [3, b.maximumHeightM, true],
      [5, Math.min(b.minimumRadiusM, R + c[2]), false],
      [7, render.maximumCanonicalErrorM, true]]) checkOutward(c[i], ideal, up);
    assert.ok(c[5] <= Math.fround(R + c[2]));
    const rescaled = Math.hypot(1, b.tangentSlopeUpperBound * b.minimumRadiusM / c[5]);
    assert.ok(c[4] >= rescaled, 'L must cover the expanded radial domain');
    checkOutward(c[4], rescaled * (1 + 256 * Number.EPSILON), true);
    assert.deepEqual(c.slice(8), new Float32Array(8));
    assert.ok(c.every(Number.isFinite));
    assert.ok(c[2] < -12000 && c[3] > 10000, 'global extrema include outward engineering padding');
    if (render.levelIndex === 0) assert.equal(c[7], 0);
    else assert.ok(c[7] > 0);
  }
});

test('every array read is defensive, including cached exports and source arrays', async () => {
  for (const { render, asset } of (await fixture()).levels) {
    const p = createFineReliefLodTracePacket(render), w = p.words, c = p.config;
    const expectedWords = w.slice(), expectedConfig = c.slice();
    assert.notEqual(w.buffer, p.words.buffer); assert.notEqual(c.buffer, p.config.buffer);
    assert.notEqual(w.buffer, c.buffer);
    w.fill(NaN); c.fill(Infinity); asset.heights.fill(-9999);
    assert.deepEqual(p.words, expectedWords); assert.deepEqual(p.config, expectedConfig);
    assert.deepEqual(createFineReliefLodTracePacket(render).words, expectedWords);
  }
});

test('unowned inputs, structural clones and proxies fail closed', async () => {
  const f = await fixture(), { render, asset } = f.levels[0];
  for (const value of [null, undefined, 1, {}, f.base, f.canonical, asset, { ...render },
    Object.freeze({ ...render }), new Proxy(render, {}), createFineReliefLodTracePacket(render)]) {
    assert.throws(() => createFineReliefLodTracePacket(value), /Owned/);
  }
});

test('owned radii must be exactly finite F32; valid lower and large limits retain their frame', async () => {
  const f = await fixture(), asset = f.levels[2].asset;
  for (const radius of [R + .25, 100000.001, 1e40]) {
    const canonical = createFineRelief(f.base, f.tiles, { ...f.plan, radius });
    const render = await createFineReliefRenderLod(canonical, asset);
    assert.throws(() => createFineReliefLodTracePacket(render), /exactly finite F32/);
  }
  const unsupported = createFineRelief(f.base, f.tiles, { ...f.plan, radius: 2 ** 100 });
  const awaitedUnsupported = await createFineReliefRenderLod(unsupported, asset);
  assert.throws(() => createFineReliefLodTracePacket(awaitedUnsupported), /Trace config domain/);
  for (const radius of [100000, 2 ** 40]) {
    const canonical = createFineRelief(f.base, f.tiles, { ...f.plan, radius });
    const render = await createFineReliefRenderLod(canonical, asset);
    const p = createFineReliefLodTracePacket(render);
    assert.equal(p.config[1], radius);
    assert.ok(p.config.every(Number.isFinite));
    assert.ok(p.config[5] > 0);
    const c = p.config, b = fineReliefLodTraceBounds(render);
    assert.ok(c[5] <= Math.fround(radius + c[2]));
    assert.ok(c[5] <= b.minimumRadiusM);
    assert.ok(c[4] >= Math.hypot(1, b.tangentSlopeUpperBound * b.minimumRadiusM / c[5]));
    assert.deepEqual(bytes(p.words), bytes(createFineReliefLodSamplingPacket(render).words));
  }
});
