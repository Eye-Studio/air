import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCharacterLodUploadOwner } from '../engine/character/lod-upload-owner.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function makeLayer({ dirty = true, lodLevel = 'medium', enabled = true } = {}) {
  let meshUploadDirty = dirty;
  let uploadedLevel = 'full';
  const marks = [];
  return {
    rasterLodEnabled: enabled,
    get meshUpload() {
      return {
        lodLevel,
        indices: new Uint16Array([0, 1, 2]),
        indexCount: 3,
        vertexCount: 3,
      };
    },
    getRasterLodStatus() {
      return { meshUploadDirty, uploadedLevel, selectedLevel: lodLevel };
    },
    markRasterLodUploaded(level) {
      marks.push(level);
      uploadedLevel = level;
      meshUploadDirty = false;
    },
    setDirty(value) { meshUploadDirty = value; },
    setUploaded(level) { uploadedLevel = level; },
    get marks() { return marks; },
  };
}

function makeRhi({ fail = false, delayMs = 0 } = {}) {
  const uploads = [];
  return {
    uploads,
    async uploadCharacterMesh(mesh) {
      uploads.push(mesh?.lodLevel || 'full');
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      if (fail) throw new Error('mock-upload-reject');
    },
  };
}

async function settle(owner) {
  const pending = owner.pending;
  if (pending) await pending;
  await Promise.resolve();
  await Promise.resolve();
}

test('rejection does not microtask-reschedule the same upload', async () => {
  let closed = false;
  const layer = makeLayer({ dirty: true, lodLevel: 'distant' });
  const rhi = makeRhi({ fail: true });
  const errors = [];
  const owner = createCharacterLodUploadOwner({
    isClosed: () => closed,
    getLayer: () => layer,
    getRhi: () => rhi,
    onError: (e) => errors.push(String(e?.message || e)),
  });

  assert.equal(owner.schedule(), true);
  await settle(owner);
  assert.equal(owner.lastOutcome, 'rejected');
  assert.equal(owner.rejectedKey, 'distant');
  assert.equal(rhi.uploads.length, 1);
  assert.equal(layer.marks.length, 0);
  assert.equal(layer.getRasterLodStatus().meshUploadDirty, true);

  // Immediate retry of the rejected same upload is blocked.
  assert.equal(owner.schedule(), false);
  assert.equal(rhi.uploads.length, 1);
  assert.deepEqual(errors, ['mock-upload-reject']);
});

test('teardown cancels in-flight commit and stops rhi-null spin', async () => {
  let closed = false;
  const layer = makeLayer({ dirty: true, lodLevel: 'medium' });
  let rhi = makeRhi({ delayMs: 20 });
  const owner = createCharacterLodUploadOwner({
    isClosed: () => closed,
    getLayer: () => layer,
    getRhi: () => rhi,
  });

  assert.equal(owner.schedule(), true);
  const pending = owner.pending;
  closed = true;
  rhi = null;
  owner.cancel();
  await pending;
  await settle(owner);

  assert.equal(owner.lastOutcome, 'stale');
  assert.equal(layer.marks.length, 0);
  // Missing RHI must not start a promise that finally-reschedules.
  assert.equal(owner.schedule(), false);
  assert.equal(owner.pending, null);
});

test('successful supersession chains one follow-up for the advanced selection', async () => {
  let closed = false;
  let lodLevel = 'medium';
  let meshUploadDirty = true;
  const marks = [];
  const uploads = [];
  const layer = {
    rasterLodEnabled: true,
    get meshUpload() {
      return { lodLevel, indices: new Uint16Array([0, 1, 2]), indexCount: 3, vertexCount: 3 };
    },
    getRasterLodStatus() {
      return { meshUploadDirty, uploadedLevel: marks.at(-1) || 'full', selectedLevel: lodLevel };
    },
    markRasterLodUploaded(level) {
      marks.push(level);
      // First commit lands medium while selection already advanced to distant.
      if (level === 'medium') {
        lodLevel = 'distant';
        meshUploadDirty = true;
      } else {
        meshUploadDirty = false;
      }
    },
  };
  const rhi = {
    async uploadCharacterMesh(mesh) {
      uploads.push(mesh.lodLevel || 'full');
    },
  };
  const owner = createCharacterLodUploadOwner({
    isClosed: () => closed,
    getLayer: () => layer,
    getRhi: () => rhi,
  });

  assert.equal(owner.schedule(), true);
  await settle(owner);
  // Allow chained supersession promise to finish.
  await settle(owner);

  assert.deepEqual(uploads, ['medium', 'distant']);
  assert.deepEqual(marks, ['medium', 'distant']);
  assert.equal(owner.lastOutcome, 'ok');
  assert.equal(meshUploadDirty, false);
});

test('stale owner identity after RHI replace skips markUploaded', async () => {
  let closed = false;
  const layer = makeLayer({ dirty: true, lodLevel: 'medium' });
  let rhi = makeRhi({ delayMs: 15 });
  const owner = createCharacterLodUploadOwner({
    isClosed: () => closed,
    getLayer: () => layer,
    getRhi: () => rhi,
  });
  assert.equal(owner.schedule(), true);
  const pending = owner.pending;
  rhi = makeRhi(); // new identity while awaiting
  await pending;
  await settle(owner);
  assert.equal(owner.lastOutcome, 'stale');
  assert.equal(layer.marks.length, 0);
});

test('clearRejection allows a later retry after transient failure', async () => {
  let closed = false;
  const layer = makeLayer({ dirty: true, lodLevel: 'medium' });
  let shouldFail = true;
  const rhi = {
    uploads: [],
    async uploadCharacterMesh(mesh) {
      this.uploads.push(mesh.lodLevel || 'full');
      if (shouldFail) throw new Error('transient');
    },
  };
  const owner = createCharacterLodUploadOwner({
    isClosed: () => closed,
    getLayer: () => layer,
    getRhi: () => rhi,
    onError() {},
  });
  assert.equal(owner.schedule(), true);
  await settle(owner);
  assert.equal(owner.rejectedKey, 'medium');
  assert.equal(owner.schedule(), false);
  shouldFail = false;
  owner.clearRejection();
  assert.equal(owner.schedule(), true);
  await settle(owner);
  assert.equal(owner.lastOutcome, 'ok');
  assert.deepEqual(rhi.uploads, ['medium', 'medium']);
  assert.deepEqual(layer.marks, ['medium']);
});

test('app.js wires owner cancel on teardown and no finally-always-reschedule', () => {
  const src = readFileSync(join(root, 'env/browser/app.js'), 'utf8');
  assert.match(src, /createCharacterLodUploadOwner/);
  assert.match(src, /characterLodUploadOwner\?\.cancel\(\)/);
  assert.match(src, /rejectedKey === lod/);
  assert.doesNotMatch(src, /characterRasterLodSync = syncCharacterMeshToRHI\(\)\.finally/);
  assert.match(src, /chainSupersession/);
});
