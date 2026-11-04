import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineRelief, fineReliefPlan, fineReliefSourceSnapshot } from '../engine/terrain/fine-relief.mjs';
import { createFineReliefRenderLod, createFineReliefLodSamplingPacket } from '../engine/terrain/fine-relief-render-lod.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE, TILE_CELLS } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

const radius = 6371000;
const bytes = words => Buffer.from(words.buffer, words.byteOffset, words.byteLength);
let fixtures;
function setup() {
  return fixtures ??= (async () => {
    const plan = fineReliefPlan(0, 179.5);
    const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
      values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
        const gx = (x * TILE_CELLS + n % TILE_SIZE + 21600 - 1) % 21600;
        const gy = y * TILE_CELLS + Math.floor(n / TILE_SIZE) - 1;
        return 1000 + 200 * Math.sin(gx / 23) + 150 * Math.cos(gy / 17);
      }) }));
    const fields = [0, 300].map(shift => {
      const base = decodeGlobalRelief(encodeGlobalRelief(16, 8,
        Float32Array.from({ length: 128 }, (_, i) => shift + i * 1.25 - 80)));
      const canonical = createFineRelief(base, tiles, { ...plan, radius });
      return { base, canonical, original: canonical.gpuPacket(radius) };
    });
    const source = fineReliefSourceSnapshot(fields[0].canonical);
    const levels = await Promise.all([0, 3, 10].map(async levelIndex => {
      const encoded = await createReliefLodAsset(source, { levelIndex });
      const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
      const render = await createFineReliefRenderLod(fields[0].canonical, asset);
      return { asset, render };
    }));
    return { plan, fields, source, levels };
  })();
}

test('sampling packet has exact non-traversal header, descriptor and owned level bytes', async () => {
  const { plan, fields, levels, source } = await setup();
  const parent = fields[0].base.gpuPacket(radius);
  for (const { asset, render } of levels) {
    const packet = createFineReliefLodSamplingPacket(render), words = packet.words;
    const descriptor = 16 + parent[2] * parent[3], fineOffset = descriptor + 8;
    assert.ok(words instanceof Float32Array);
    assert.equal(words.length, fineOffset + asset.width * asset.height);
    assert.equal(words.byteLength, words.length * 4);
    assert.deepEqual(words.subarray(0, 16), new Float32Array([
      5, 0, parent[2], parent[3], 0, 0, 0, parent[7], parent[8],
      fineOffset, asset.width, plan.x, plan.y, .5, 10800, descriptor,
    ]));
    assert.deepEqual(words.subarray(descriptor, fineOffset), new Float32Array([
      1, asset.width, asset.height, fineOffset, asset.levelIndex, 601, 60, .5,
    ]));
    assert.deepEqual(bytes(words.subarray(16, descriptor)), bytes(parent.subarray(16)));
    assert.deepEqual(bytes(words.subarray(fineOffset)), bytes(asset.heights));
    if (asset.levelIndex === 0) assert.deepEqual(bytes(words.subarray(fineOffset)), bytes(source.heights));
    else {
      assert.ok(asset.width < source.width);
      assert.notEqual(words.subarray(fineOffset).byteLength, source.heights.byteLength);
    }
    assert.ok(words.every(Number.isFinite));
  }
});

test('sampling metadata is frozen, explicit and preserves verified render identities', async () => {
  const { levels } = await setup();
  for (const { render } of levels) {
    const packet = createFineReliefLodSamplingPacket(render);
    assert.equal(Object.isFrozen(packet), true);
    assert.equal(packet.abi, 'air-fine-relief-lod-sampling-v1');
    assert.equal(packet.runtimeAdmitted, false);
    for (const key of ['sourceGeneration', 'canonicalPacketSha256', 'artifactSha256', 'levelIndex']) {
      assert.equal(packet[key], render[key]);
    }
    assert.deepEqual(packet.geography, render.geography);
    assert.equal(Object.isFrozen(packet.geography), true);
    assert.equal(typeof Object.getOwnPropertyDescriptor(packet, 'words').get, 'function');
    assert.equal('gpuPacket' in packet, false);
  }
});

test('every words access is defensive and cannot corrupt later packets or the CPU view', async () => {
  const { levels } = await setup();
  for (const { render } of levels) {
    const packet = createFineReliefLodSamplingPacket(render);
    const first = packet.words, second = packet.words, expected = second.slice();
    const lat = 85 - render.geography.y * 5, lon = render.geography.x * 5 - 175;
    const before = render.sampleHeight(lat, lon);
    assert.notEqual(first, second);
    assert.notEqual(first.buffer, second.buffer);
    first.fill(NaN);
    assert.deepEqual(second, expected);
    second.fill(-1234);
    assert.deepEqual(packet.words, expected);
    assert.deepEqual(createFineReliefLodSamplingPacket(render).words, expected);
    assert.equal(render.sampleHeight(lat, lon), before);
  }
});

test('same fine asset over different parents retains distinct parent payload and identity', async () => {
  const { fields, levels } = await setup();
  const { asset, render } = levels[1];
  const other = await createFineReliefRenderLod(fields[1].canonical, asset);
  const a = createFineReliefLodSamplingPacket(render), b = createFineReliefLodSamplingPacket(other);
  assert.equal(a.sourceGeneration, b.sourceGeneration);
  assert.equal(a.artifactSha256, b.artifactSha256);
  assert.notEqual(a.canonicalPacketSha256, b.canonicalPacketSha256);
  assert.deepEqual(a.geography, b.geography);
  const aw = a.words, bw = b.words;
  assert.notDeepEqual(aw.subarray(16, aw[15]), bw.subarray(16, bw[15]));
  assert.notEqual(aw[7], bw[7]);
  assert.notEqual(aw[8], bw[8]);
  assert.deepEqual(aw.subarray(aw[9]), bw.subarray(bw[9]));
});

test('only branded render views export; all exports leave canonical production bytes unchanged', async () => {
  const { fields, levels } = await setup();
  const render = levels[0].render;
  for (const value of [null, undefined, {}, fields[0].base, fields[0].canonical, levels[0].asset,
    { ...render }, Object.freeze({ ...render }), new Proxy(render, {}), structuredClone(render.geography)]) {
    assert.throws(() => createFineReliefLodSamplingPacket(value), TypeError);
  }
  for (const field of fields) {
    for (const { asset } of levels) {
      const view = await createFineReliefRenderLod(field.canonical, asset);
      createFineReliefLodSamplingPacket(view).words.fill(NaN);
    }
    assert.deepEqual(bytes(field.canonical.gpuPacket(radius)), bytes(field.original));
  }
});
