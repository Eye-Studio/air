import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareReliefMigration } from '../engine/terrain/relief-migration.mjs';

const body = { radius: 6371000, center: { x: 1e12, y: 0, z: -1e12 } };

test('initial point deferral is restricted to the existing precision QA gate', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const declaration = app.match(/const deferInitialPoint = precisionQA[\s\S]*?;/)?.[0];
  assert.ok(declaration);
  const read = new Function('precisionQA', 'location', 'URLSearchParams', `${declaration} return deferInitialPoint;`);
  assert.equal(read(false, { search: '?pointBootstrap=defer' }, URLSearchParams), false);
  assert.equal(read(true, { search: '?pointBootstrap=defer' }, URLSearchParams), true);
  assert.equal(read(true, { search: '' }, URLSearchParams), false);
  assert.match(app, /forceResetAccumulation = true; terrainHudNextTime = 0;\s*motionHistory\?\.resetAll\(\);/,
    'accepted world publication invalidates camera motion history');
});
function setup() {
  const pos = { x: body.center.x, y: 0, z: body.center.z + body.radius + 103 };
  const sphere = { pos, prevPos: { ...pos, x: pos.x - .25 }, vel: { x: .5, y: 1, z: 2 },
    radius: .4, mass: 80, material: 'retained' };
  const object = { type: 'box', center: { ...pos, z: pos.z + 2 }, half: { x: 1, y: 2, z: 3 } };
  const args = { spheres: [sphere], sceneObjects: [object], playerIndex: 0, player: sphere };
  const before = structuredClone(args), calls = [];
  let staged;
  const prepare = () => prepareReliefMigration({ body, previous: { sampleHeight: () => 100 },
    next: { sampleHeight: () => 180 }, physicsArgs: args,
    prepareWorld(next) {
      staged = next;
      return { commit() { calls.push('commit'); }, rollback() { calls.push('rollback'); }, dispose() { calls.push('dispose'); } };
    } });
  return { args, before, calls, prepare, get staged() { return staged; } };
}

test('source migration stages copies, preserves clearance/velocity and rolls all live poses back', () => {
  const w = setup(), transaction = w.prepare();
  assert.deepEqual(w.args, w.before);
  assert.notEqual(w.staged.spheres[0], w.args.spheres[0]);
  assert.equal(w.staged.player, w.staged.spheres[0]);
  assert.equal(w.staged.spheres[0].pos.z, w.before.player.pos.z + 80);
  const posIdentity = w.args.player.pos, velocityIdentity = w.args.player.vel;
  transaction.commit();
  assert.equal(w.args.player.pos, posIdentity); assert.equal(w.args.player.vel, velocityIdentity);
  assert.equal(w.args.player.pos.z, w.before.player.pos.z + 80);
  assert.equal(w.args.player.prevPos.z, w.before.player.prevPos.z + 80);
  assert.deepEqual(w.args.player.vel, w.before.player.vel);
  assert.equal(w.args.sceneObjects[0].center.z, w.before.sceneObjects[0].center.z + 80);
  transaction.rollback(); assert.deepEqual(w.args, w.before);
  transaction.dispose(); transaction.dispose();
  assert.deepEqual(w.calls, ['commit', 'rollback', 'dispose']);
  assert.throws(() => transaction.commit(), /closed/);
});

test('a changed live pose/velocity/vector identity/membership cannot publish a stale migration', () => {
  for (const mutate of [w => w.args.player.pos.x++, w => w.args.player.vel.z++,
    w => { w.args.player.pos = { ...w.args.player.pos }; },
    w => w.args.spheres.push({ ...w.args.player }), w => { w.args.sceneObjects[0] = { ...w.args.sceneObjects[0] }; }]) {
    const w = setup(), txn = w.prepare(); mutate(w);
    assert.throws(() => txn.commit(), /live pose changed/);
    assert.deepEqual(w.calls, []); txn.rollback(); txn.dispose();
  }
});

test('invalid source or unsupported attachments fail before staging any physics', () => {
  const w = setup(); w.args.sceneObjects[0].type = 'lineLight';
  assert.throws(() => w.prepare(), /explicit box attachments/);
  assert.deepEqual(w.calls, []);
  w.args.sceneObjects = [];
  assert.throws(() => prepareReliefMigration({ body, previous: { sampleHeight: () => 0 },
    next: { sampleHeight: () => NaN }, physicsArgs: w.args, prepareWorld() { throw Error('must not stage'); } }), /height/);
});

test('an explicitly shared surface anchor moves structural boxes rigidly on a varying height field', () => {
  const w = setup(), anchor = { ...w.args.sceneObjects[0].center };
  w.args.sceneObjects[0].surfaceAnchor = anchor;
  w.args.sceneObjects.push({ ...w.args.sceneObjects[0], center: { ...anchor, y: 3 }, name: 'roof' });
  const separation = w.args.sceneObjects[1].center.y - w.args.sceneObjects[0].center.y;
  const txn = prepareReliefMigration({ body, previous: { sampleHeight: () => 100 },
    next: { sampleHeight: lat => 180 + lat * 1e4 }, physicsArgs: w.args,
    prepareWorld() { return { commit() {}, rollback() {}, dispose() {} }; } });
  txn.commit();
  assert.equal(w.args.sceneObjects[1].center.y - w.args.sceneObjects[0].center.y, separation);
  assert.equal(w.args.sceneObjects[0].surfaceAnchor, w.args.sceneObjects[1].surfaceAnchor);
  assert.equal(anchor.z, w.before.sceneObjects[0].center.z + 80);
  txn.rollback(); assert.deepEqual(anchor, w.before.sceneObjects[0].center); txn.dispose();
});
