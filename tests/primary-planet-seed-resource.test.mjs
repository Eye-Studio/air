import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createOwnedPrimaryPlanetCover } from '../engine/terrain/planet-screen-error-cover.mjs';
import { packPrimaryPlanetCover, restorePrimaryPlanetCover } from '../engine/terrain/primary-planet-cover-packet.mjs';
import { createPrimaryPlanetSeedResource, PRIMARY_PLANET_SEED_LAYOUT } from '../rhi/primary-planet-seed-resource.mjs';

const radius = 6371000, generation = 'primary-seed-resource-flat';
const bodyCenter = { x: 1000, y: -2000, z: 3000 };
const position = { x: 0, y: 0, z: radius * 4 };
const camera = { position: { x: bodyCenter.x, y: bodyCenter.y, z: position.z + bodyCenter.z },
  right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: -1 }, fov: 90 };
const views = [{ position, forward: camera.forward, width: 16, height: 16,
  verticalFovDegrees: 360 / Math.PI * Math.atan(.5 * Math.tan(camera.fov * Math.PI / 360)) }];
const relief = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8)));
const source = prepareGeographicSectorHeightBounds({ snapshot: snapshotMeshReliefSource(relief, { radius }), generation });
const owned = createOwnedPrimaryPlanetCover({ source, views, cells: 2, maxLeaves: 512, pixelError: 32 });
const packet = packPrimaryPlanetCover(owned);
const cover = () => restorePrimaryPlanetCover(structuredClone(packet));
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

async function harness({ manualFences = false } = {}) {
  const textures = [], uploads = [], released = [], draws = [], clears = [], fences = [];
  let failUpload = Infinity, failTexture = Infinity, textureCalls = 0, passDisposed = 0, frameBegins = 0, passCreates = 0;
  const device = { limits: { maxTextureDimension2D: 128 }, queue: {
    onSubmittedWorkDone() { return manualFences ? new Promise((resolve, reject) => fences.push({ resolve, reject })) : Promise.resolve(); },
  }, createTexture(descriptor) {
    if (++textureCalls === failTexture) throw Error('texture failure');
    const texture = { descriptor, destroyed: 0, destroy() { this.destroyed++; }, createView() { return { texture }; } };
    textures.push(texture); return texture;
  }, createBindGroup: descriptor => ({ descriptor }) };
  const pass = { upload(mesh) {
    if (uploads.length === failUpload) throw Error('upload failure');
    const handle = { mesh, id: uploads.length }; uploads.push(handle); return handle;
  }, releaseMesh(handle) { assert.equal(passDisposed, 0); released.push(handle); },
  beginFrame() { frameBegins++; }, encodeBatch(encoder, handles, options) {
    for (const handle of handles) draws.push({ encoder, handle, options });
  },
  dispose() { passDisposed++; } };
  const owner = await createPrimaryPlanetSeedResource(device, { layout: PRIMARY_PLANET_SEED_LAYOUT,
    createPass: async (actualDevice, options) => {
      passCreates++;
      assert.equal(actualDevice, device);
      assert.deepEqual(options, { bodySplit: true, allowMirrored: true, maxMeshes: 1024, maxDraws: 1536 }); return pass;
    } });
  const token = {};
  owner.setSource(token);
  const encoder = { beginRenderPass(descriptor) { const call = { descriptor, ended: false }; clears.push(call);
    return { end() { call.ended = true; } }; } };
  const args = { encoder, camera, bodyCenter, radius, token, viewport: { x: 0, y: 0, width: 16, height: 16 }, targetWidth: 32, targetHeight: 32 };
  return { owner, token, encoder, args, textures, uploads, released, draws, clears, fences,
    failUploadAt(n) { failUpload = n; }, failTextureAt(n) { failTexture = n; },
    get disposed() { return passDisposed; }, get frameBegins() { return frameBegins; }, get passCreates() { return passCreates; },
    async drain() { while (fences.length) { fences.shift().resolve(); await tick(); } },
    async close() { const pending = owner.dispose(); await tick(); await this.drain(); await pending; } };
}

test('fixture is a real small restored primary cover, not a fabricated marker', () => {
  const restored = cover();
  assert.equal(restored.meshes.length, 6);
  assert.equal(restored.cells, 2);
  assert.equal(restored.gpuAdmitted, false);
  assert.ok(restored.meshes.every(m => m.positions.length === 27 && m.indices.length === 24));
});

test('installation requires restored ownership and the current source identity', async () => {
  const h = await harness();
  for (const invalid of [owned, packet, { ...cover() }])
    await assert.rejects(h.owner.install(invalid, { token: h.token }), /Restored/);
  await assert.rejects(h.owner.install(cover(), { token: {} }), /Stale/);
  assert.equal(h.uploads.length, 0);
  assert.equal(h.owner.setSource(h.token), false);
  await h.close();
});

test('enabled defaults true, accepts only booleans and reports actual transitions', async () => {
  const h = await harness();
  assert.equal(h.owner.status().enabled, true);
  assert.equal(h.owner.setEnabled(true), false);
  for (const invalid of [undefined, null, 0, 1, '', 'false', {}, [], new Boolean(false)]) {
    assert.throws(() => h.owner.setEnabled(invalid), TypeError);
    assert.equal(h.owner.status().enabled, true);
  }
  assert.equal(h.owner.setEnabled(false), true);
  assert.equal(h.owner.status().enabled, false);
  assert.equal(h.owner.setEnabled(false), false);
  assert.throws(() => h.owner.setEnabled('true'), TypeError);
  assert.equal(h.owner.status().enabled, false);
  assert.equal(h.owner.setEnabled(true), true);
  assert.equal(h.owner.status().enabled, true);
  await h.close();
});

test('disabled encoding clears UNKNOWN and re-enable reuses the same cover, targets and pass', async () => {
  const h = await harness(); await h.owner.install(cover(), { token: h.token });
  const handles = h.uploads.slice();
  h.owner.beginFrame(h.encoder);
  const initial = h.owner.encodeView(h.args);
  assert.equal(initial.admitted, true); assert.ok(initial.revision > 0);
  h.owner.finishFrame(h.encoder);
  assert.equal(h.owner.setEnabled(false), true);
  assert.equal(h.owner.setSource(h.token), false);
  assert.equal(h.owner.status().generation, generation);
  assert.equal(h.owner.status().meshes, handles.length);
  h.owner.beginFrame(h.encoder);
  const disabled = h.owner.encodeView(h.args);
  assert.equal(disabled.admitted, false); assert.equal(disabled.generation, null); assert.equal(disabled.revision, 0);
  assert.equal(disabled.bindGroup, initial.bindGroup);
  assert.equal(h.draws.length, handles.length);
  assert.equal(h.clears.length, 2);
  const clear = h.clears[1];
  assert.equal(clear.ended, true);
  assert.equal(clear.descriptor.colorAttachments[0].loadOp, 'clear');
  assert.deepEqual(clear.descriptor.colorAttachments[0].clearValue, { r: 0, g: 0, b: 0, a: -1 });
  assert.equal(clear.descriptor.depthStencilAttachment.depthClearValue, 0);
  h.owner.encodeView({ ...h.args, viewport: { x: 16, y: 0, width: 16, height: 16 } });
  assert.equal(h.clears.length, 2, 'disabled disjoint view must preserve normal clear semantics');
  h.owner.encodeView(h.args);
  assert.equal(h.clears.length, 3, 'disabled overlapping view must clear UNKNOWN again');
  assert.equal(h.draws.length, handles.length);
  h.owner.finishFrame(h.encoder);
  await tick(); assert.equal(h.released.length, 0);
  assert.equal(h.owner.setEnabled(true), true);
  h.owner.beginFrame(h.encoder);
  const resumed = h.owner.encodeView(h.args);
  assert.equal(resumed.admitted, true); assert.equal(resumed.generation, initial.generation);
  assert.equal(resumed.revision, initial.revision); assert.equal(resumed.bindGroup, initial.bindGroup);
  assert.deepEqual(h.draws.slice(handles.length).map(d => d.handle), handles);
  assert.deepEqual(h.uploads, handles); assert.equal(h.released.length, 0);
  assert.equal(h.passCreates, 1); assert.equal(h.textures.length, 2); assert.equal(h.disposed, 0);
  h.owner.finishFrame(h.encoder); await h.close();
});

test('disabled encoding still validates inputs before clearing UNKNOWN', async () => {
  const h = await harness(); await h.owner.install(cover(), { token: h.token });
  h.owner.setEnabled(false);
  assert.throws(() => h.owner.encodeView(h.args), /encoder mismatch/);
  h.owner.beginFrame(h.encoder);
  for (const patch of [{ encoder: {} }, { camera: { ...camera, fov: NaN } },
    { viewport: { x: 20, y: 0, width: 16, height: 16 } }, { targetWidth: 0 },
    ...[-1, 5, .5, NaN].map(coverageSampleIndex => ({ coverageSampleIndex }))])
    assert.throws(() => h.owner.encodeView({ ...h.args, ...patch }));
  assert.equal(h.clears.length, 0); assert.equal(h.draws.length, 0);
  h.owner.finishFrame(h.encoder); await h.close();
});

test('partial upload failure rolls back only new handles and preserves active admission atomically', async () => {
  const h = await harness();
  await h.owner.install(cover(), { token: h.token });
  const old = h.uploads.slice();
  h.failUploadAt(old.length + 2);
  const pending = h.owner.install(cover(), { token: h.token });
  assert.equal(h.owner.status().installing, true);
  assert.equal(h.owner.status().meshes, old.length);
  await assert.rejects(pending, /upload failure/);
  assert.deepEqual(h.released, h.uploads.slice(old.length));
  h.owner.beginFrame(h.encoder);
  assert.equal(h.owner.encodeView(h.args).admitted, true);
  assert.deepEqual(h.draws.map(d => d.handle), old);
  h.owner.finishFrame(h.encoder); await h.close();
});

test('all five jitter samples admit exact body-relative camera and use the borrowed encoder', async () => {
  const h = await harness(); await h.owner.install(cover(), { token: h.token });
  const offsets = [{ x: 0, y: 0 }, { x: -.25, y: -.25 }, { x: .25, y: -.25 }, { x: -.25, y: .25 }, { x: .25, y: .25 }];
  h.owner.beginFrame(h.encoder);
  for (let i = 0; i < 5; i++) {
    const result = h.owner.encodeView({ ...h.args, coverageSampleIndex: i });
    assert.equal(result.admitted, true); assert.equal(result.generation, generation);
    for (const draw of h.draws.slice(i * 6, (i + 1) * 6)) {
      assert.equal(draw.encoder, h.encoder); assert.deepEqual(draw.options.sampleOffset, offsets[i]);
      assert.equal(draw.options.clear, false); assert.equal(draw.options.bodyCenter, bodyCenter);
      assert.equal(draw.options.hitView, result.bindGroup.descriptor.entries[0].resource);
    }
  }
  assert.equal(h.frameBegins, 1); assert.equal(h.draws.length, 30);
  assert.ok(h.clears.every(c => c.ended && c.descriptor.colorAttachments[0].clearValue.a === -1
    && c.descriptor.depthStencilAttachment.depthClearValue === 0));
  h.owner.finishFrame(h.encoder); await h.close();
});

const mismatches = {
  position: { camera: { ...camera, position: { ...camera.position, x: camera.position.x + .001 } } },
  forward: { camera: { ...camera, forward: { x: 1, y: 0, z: 0 }, right: { x: 0, y: 0, z: 1 } } },
  FOV: { camera: { ...camera, fov: 90.001 } },
  width: { viewport: { x: 0, y: 0, width: 17, height: 16 } },
  height: { viewport: { x: 0, y: 0, width: 16, height: 17 } },
  radius: { radius: radius + .001 }, token: { token: {} },
};
for (const [name, patch] of Object.entries(mismatches)) test(`${name} mismatch clears UNKNOWN without drawing`, async () => {
  const h = await harness(); await h.owner.install(cover(), { token: h.token }); h.owner.beginFrame(h.encoder);
  const result = h.owner.encodeView({ ...h.args, ...patch });
  assert.equal(result.admitted, false); assert.equal(result.generation, null);
  assert.equal(h.draws.length, 0); assert.equal(h.clears.length, 1);
  assert.deepEqual(h.clears[0].descriptor.colorAttachments[0].clearValue, { r: 0, g: 0, b: 0, a: -1 });
  h.owner.finishFrame(h.encoder); await h.close();
});

test('absent cover still validates camera, bounds, jitter and encoder before clearing UNKNOWN', async () => {
  const h = await harness();
  assert.throws(() => h.owner.encodeView(h.args), /encoder mismatch/);
  h.owner.beginFrame(h.encoder);
  for (const patch of [{ encoder: {} }, { camera: { ...camera, fov: NaN } },
    { viewport: { x: 20, y: 0, width: 16, height: 16 } }, { targetWidth: 0 },
    ...[-1, 5, .5, NaN].map(coverageSampleIndex => ({ coverageSampleIndex }))])
    assert.throws(() => h.owner.encodeView({ ...h.args, ...patch }));
  assert.equal(h.clears.length, 0);
  assert.equal(h.owner.encodeView(h.args).admitted, false);
  h.owner.finishFrame(h.encoder); await h.close();
});

test('encoding guards every mutation and finish requires the identical encoder', async () => {
  const h = await harness(); h.owner.beginFrame(h.encoder);
  assert.throws(() => h.owner.beginFrame(h.encoder), /idle encoder/);
  assert.throws(() => h.owner.setSource({}), /idle encoder/);
  for (const enabled of [true, false])
    assert.throws(() => h.owner.setEnabled(enabled), /idle encoder/);
  assert.equal(h.owner.status().enabled, true);
  await assert.rejects(h.owner.install(cover(), { token: h.token }), /idle encoder/);
  assert.throws(() => h.owner.dispose(), /idle encoder/);
  assert.throws(() => h.owner.finishFrame({}), /encoder mismatch/);
  assert.equal(h.owner.status().encoding, true);
  h.owner.finishFrame(h.encoder);
  assert.throws(() => h.owner.finishFrame(h.encoder), /encoder mismatch/);
  await h.close();
  assert.throws(() => h.owner.beginFrame(h.encoder), /closed/);
  assert.throws(() => h.owner.setSource({}), /closed/);
  for (const enabled of [true, false])
    assert.throws(() => h.owner.setEnabled(enabled), /closed/);
  await assert.rejects(h.owner.install(cover(), { token: h.token }), /closed/);
});

test('target resize is forbidden within a frame and retires old textures only after a fence', async () => {
  const h = await harness({ manualFences: true }); h.owner.beginFrame(h.encoder);
  const initial = h.owner.encodeView(h.args);
  assert.equal(h.owner.encodeView(h.args).bindGroup, initial.bindGroup);
  assert.throws(() => h.owner.encodeView({ ...h.args, targetWidth: 64 }), /new frame/);
  assert.equal(h.textures.length, 2);
  h.owner.finishFrame(h.encoder); h.owner.beginFrame(h.encoder);
  h.owner.encodeView({ ...h.args, targetWidth: 64 });
  assert.equal(h.textures.length, 4); assert.ok(h.textures.every(t => t.destroyed === 0));
  h.owner.finishFrame(h.encoder); await h.drain();
  assert.deepEqual(h.textures.map(t => t.destroyed), [1, 1, 0, 0]); await h.close();
  assert.ok(h.textures.every(t => t.destroyed === 1));
});

test('disjoint views in one frame must not clear previously encoded seed pixels', async () => {
  const h = await harness(); await h.owner.install(cover(), { token: h.token });
  h.owner.beginFrame(h.encoder);
  const first = h.owner.encodeView(h.args);
  const second = h.owner.encodeView({ ...h.args, viewport: { x: 16, y: 0, width: 16, height: 16 } });
  h.owner.finishFrame(h.encoder);
  await h.close();
  assert.equal(first.admitted, true); assert.equal(second.admitted, true);
  assert.equal(first.bindGroup, second.bindGroup);
  // Attachment loadOp clear affects the entire texture, regardless of viewport.
  const wholeTargetClears = h.clears.filter(c => c.descriptor.colorAttachments[0].loadOp === 'clear');
  assert.equal(wholeTargetClears.length, 1, 'second view erases the first view in the shared target');
});

test('failed target allocation cleans partial textures and preserves the previous target', async () => {
  const h = await harness(); h.owner.beginFrame(h.encoder);
  const first = h.owner.encodeView(h.args); h.owner.finishFrame(h.encoder);
  h.failTextureAt(4); h.owner.beginFrame(h.encoder);
  assert.throws(() => h.owner.encodeView({ ...h.args, targetWidth: 64 }), /texture failure/);
  assert.deepEqual(h.textures.map(t => t.destroyed), [0, 0, 1]);
  assert.equal(h.owner.encodeView(h.args).bindGroup, first.bindGroup);
  h.owner.finishFrame(h.encoder); await h.close();
});

test('source changes invalidate immediately but defer release; pending installs reject stale tokens', async () => {
  const h = await harness({ manualFences: true }); await h.owner.install(cover(), { token: h.token });
  const old = h.uploads.slice(); h.owner.setSource({});
  assert.equal(h.owner.status().generation, null); assert.equal(h.released.length, 0);
  h.owner.setSource(h.token);
  const pending = h.owner.install(cover(), { token: h.token });
  await assert.rejects(h.owner.install(cover(), { token: h.token }), /already pending/);
  h.owner.setSource({}); await h.drain(); await assert.rejects(pending, /Stale/);
  assert.deepEqual(h.released, old); assert.equal(h.uploads.length, 6);
  h.owner.beginFrame(h.encoder); assert.equal(h.owner.encodeView(h.args).admitted, false);
  h.owner.finishFrame(h.encoder); await h.close();
});

test('successful replacement retires old handles only after submission completion', async () => {
  const h = await harness({ manualFences: true }); await h.owner.install(cover(), { token: h.token });
  const old = h.uploads.slice(); await h.owner.install(cover(), { token: h.token });
  assert.equal(h.released.length, 0); assert.equal(h.owner.status().meshes, 6);
  await h.drain(); assert.deepEqual(h.released, old); await h.close(); assert.equal(h.disposed, 1);
});

test('install interrupted by beginFrame cannot upload or publish until an idle retry', async () => {
  const h = await harness(); const pending = h.owner.install(cover(), { token: h.token });
  h.owner.beginFrame(h.encoder); await assert.rejects(pending, /idle encoder/);
  assert.equal(h.uploads.length, 0); assert.equal(h.owner.status().installing, false);
  h.owner.finishFrame(h.encoder); await h.owner.install(cover(), { token: h.token }); await h.close();
});

test('dispose racing an install closes admission before upload and is idempotent and fenced', async () => {
  const h = await harness({ manualFences: true });
  const installing = h.owner.install(cover(), { token: h.token });
  const disposing = h.owner.dispose(); assert.equal(h.owner.dispose(), disposing);
  await assert.rejects(installing, /closed/); assert.equal(h.uploads.length, 0);
  await tick(); assert.equal(h.disposed, 0); assert.equal(h.fences.length, 1);
  await h.drain(); await disposing; assert.equal(h.disposed, 1);
});

test('dispose interrupts an install waiting on old-generation retirement without new uploads', async () => {
  const h = await harness({ manualFences: true }); await h.owner.install(cover(), { token: h.token });
  h.owner.setSource({}); h.owner.setSource(h.token);
  const installing = h.owner.install(cover(), { token: h.token });
  const rejected = assert.rejects(installing, /closed/);
  const disposing = h.owner.dispose(); await tick();
  assert.equal(h.uploads.length, 6); assert.equal(h.disposed, 0);
  await h.drain(); await rejected; await disposing;
  assert.equal(h.uploads.length, 6); assert.equal(h.released.length, 6); assert.equal(h.disposed, 1);
});

test('dispose waits existing retirement then a final fence, including rejected fence completion', async () => {
  const h = await harness({ manualFences: true }); await h.owner.install(cover(), { token: h.token });
  h.owner.beginFrame(h.encoder); h.owner.encodeView(h.args); h.owner.finishFrame(h.encoder);
  h.owner.setSource({}); const disposing = h.owner.dispose(); await tick();
  assert.equal(h.disposed, 0); assert.equal(h.fences.length, 1);
  h.fences.shift().reject(Error('device lost')); await tick();
  assert.equal(h.released.length, 6); assert.equal(h.disposed, 0);
  assert.ok(h.textures.every(t => t.destroyed === 0)); assert.equal(h.fences.length, 1);
  await h.drain(); await disposing;
  assert.equal(h.disposed, 1); assert.ok(h.textures.every(t => t.destroyed === 1));
});
