import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';

const indexSource = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');

function loadAttemptResources() {
  const begin = indexSource.indexOf('function createCharacterAttemptResources(');
  const end = indexSource.indexOf('\nasync function createCharacterSystem', begin);
  assert.ok(begin > 0 && end > begin);
  return vm.runInNewContext(indexSource.slice(begin, end), {
    Set,
    URL: { revokeObjectURL() {} },
  });
}

function makeAttempt({ aborted = false } = {}) {
  const controller = new AbortController();
  if (aborted) controller.abort();
  const api = loadAttemptResources();
  const attempt = api.createCharacterAttemptResources(controller.signal);
  return { attempt, controller, api };
}

test('character create wires scene-abort CPU release and per-scene create contract', () => {
  assert.match(indexSource, /createCharacterAttemptResources/);
  assert.match(indexSource, /bindSceneAbortAfterPublish\(\)/);
  assert.match(indexSource, /releaseThreeCpuResources\(\)/);
  assert.doesNotMatch(indexSource, /ownedTextures/);
  assert.match(indexSource, /window\.EngineCharacter = Object\.freeze\(\{/);
  assert.match(indexSource, /create\(\{signal\}=\{\}\)/);
  assert.match(indexSource, /noteLateTexture/);
  assert.match(indexSource, /finally\{URL\.revokeObjectURL\(local\)/);
});

test('late texture decode after cleanup disposes immediately and skips ownership', () => {
  const { attempt } = makeAttempt();
  const shared = { disposed: 0, dispose() { this.disposed++; } };
  attempt.noteTexture(shared);
  attempt.releaseThreeCpuResources();
  assert.equal(shared.disposed, 1);
  const late = { disposed: 0, dispose() { this.disposed++; } };
  assert.equal(attempt.noteLateTexture(late), null);
  assert.equal(late.disposed, 1);
  assert.equal(attempt.noteLateTexture(late), null);
  assert.equal(late.disposed, 2);
});

test('successful dispose is idempotent and deduplicates materials/textures/geometry', () => {
  const { attempt, controller } = makeAttempt();
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  const mat = {
    disposed: 0,
    map: tex,
    dispose() { this.disposed++; },
  };
  const geo = { disposed: 0, dispose() { this.disposed++; } };
  const root = {
    traverse(fn) {
      fn({ geometry: geo, material: mat });
      fn({ geometry: geo, material: mat });
    },
  };
  attempt.trackObject3D(root);
  attempt.noteTexture(tex);
  const mixer = { stopped: 0, uncached: 0,
    stopAllAction() { this.stopped++; },
    uncacheRoot() { this.uncached++; },
  };
  attempt.setMixer(mixer, root);
  attempt.bindSceneAbortAfterPublish();
  attempt.releaseThreeCpuResources();
  assert.equal(tex.disposed, 1);
  assert.equal(mat.disposed, 1);
  assert.equal(geo.disposed, 1);
  assert.equal(mixer.stopped, 1);
  assert.equal(mixer.uncached, 1);
  attempt.releaseThreeCpuResources();
  assert.equal(tex.disposed, 1);
  controller.abort();
  attempt.releaseThreeCpuResources();
});

test('scene abort after publish releases owned CPU resources once via abort listener', async () => {
  const { attempt, controller } = makeAttempt();
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  attempt.noteTexture(tex);
  const foreign = { disposed: 0, dispose() { this.disposed++; } };
  attempt.bindSceneAbortAfterPublish();
  controller.abort();
  await tick();
  assert.equal(tex.disposed, 1);
  assert.equal(foreign.disposed, 0);
  attempt.releaseThreeCpuResources();
  assert.equal(tex.disposed, 1);
});

test('aborted signal before root registration still tracks FBX for catch cleanup', () => {
  const { attempt } = makeAttempt({ aborted: true });
  const geo = { disposed: 0, dispose() { this.disposed++; } };
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  const mat = { disposed: 0, map: tex, dispose() { this.disposed++; } };
  const root = {
    traverse(fn) {
      fn({ geometry: geo, material: mat });
    },
  };
  attempt.trackObject3D(root);
  assert.equal(geo.disposed, 0);
  assert.equal(mat.disposed, 0);
  assert.equal(tex.disposed, 0);
  attempt.releaseThreeCpuResources();
  assert.equal(geo.disposed, 1);
  assert.equal(mat.disposed, 1);
  assert.equal(tex.disposed, 1);
});

test('post-parse abort tracks late FBX then catch release disposes in unified order', () => {
  const { attempt, controller } = makeAttempt();
  const order = [];
  const geo = { dispose() { order.push('geo'); } };
  const root = { traverse(fn) { fn({ geometry: geo, material: null }); } };
  controller.abort();
  attempt.trackObject3D(root);
  attempt.releaseThreeCpuResources();
  assert.deepEqual(order, ['geo']);
  assert.equal(attempt.released, true);
});

test('bindSceneAbortAfterPublish with already-aborted signal releases immediately', async () => {
  const { attempt } = makeAttempt({ aborted: true });
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  attempt.noteTexture(tex);
  attempt.bindSceneAbortAfterPublish();
  assert.equal(tex.disposed, 1);
  assert.equal(attempt.released, true);
  await tick();
  attempt.releaseThreeCpuResources();
  assert.equal(tex.disposed, 1);
});

test('noteLateTexture after abort but before release tracks for catch cleanup', () => {
  const { attempt, controller } = makeAttempt();
  controller.abort();
  const late = { disposed: 0, dispose() { this.disposed++; } };
  assert.equal(attempt.noteLateTexture(late), late);
  assert.equal(late.disposed, 0);
  attempt.releaseThreeCpuResources();
  assert.equal(late.disposed, 1);
});

test('late trackObject3D after release disposes owned resources once without double disposal', () => {
  const { attempt } = makeAttempt();
  const sharedGeo = { disposed: 0, dispose() { this.disposed++; } };
  const root = {
    traverse(fn) {
      fn({ geometry: sharedGeo, material: null });
      fn({ geometry: sharedGeo, material: null });
    },
  };
  attempt.releaseThreeCpuResources();
  attempt.trackObject3D(root);
  assert.equal(sharedGeo.disposed, 1);
});

test('suit texture path always revokes object URLs and retires late decode after sibling failure', async () => {
  const revoked = [];
  let resolveLate;
  const lateDecode = new Promise((resolve) => { resolveLate = resolve; });
  const attemptApi = loadAttemptResources();
  const controller = new AbortController();
  const attempt = attemptApi.createCharacterAttemptResources(controller.signal);
  const texDisposed = [];
  const suitTexture = async () => {
    const local = 'blob:test';
    try {
      const tex = await lateDecode;
      return attempt.noteLateTexture(tex);
    } finally {
      revoked.push(local);
      URL.revokeObjectURL(local);
    }
  };
  const pending = suitTexture();
  const failed = { disposed: 0, dispose() { this.disposed++; } };
  attempt.noteTexture(failed);
  attempt.releaseThreeCpuResources();
  assert.equal(failed.disposed, 1);
  resolveLate({ disposed: 0, dispose() { this.disposed++; texDisposed.push(1); } });
  const tex = await pending;
  assert.equal(tex, null);
  assert.deepEqual(texDisposed, [1]);
  assert.deepEqual(revoked, ['blob:test']);
});