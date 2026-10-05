import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeGlassReactions } from '../engine/game/glass-reaction-merge.mjs';

function snap(extra = {}) {
  return {
    frameId: 4,
    accepted: true,
    momentReference: 'solver-origin-v1',
    ownerGeneration: 1,
    bodyGeneration: 2,
    solverFrameGeneration: 1,
    hostGeneration: Object.freeze({ ownerGeneration: 1, bodyGeneration: 2, solverFrameGeneration: 1 }),
    linear: [0.25, -0.5, 0.125],
    angular: [1, 0, -2],
    ...extra,
  };
}

test('matching accepted snapshots sum finite impulses and freeze identity metadata', () => {
  const a = snap(), b = snap({ linear: [0.75, 0.5, 0.875], angular: [-0.5, 0.25, 3] });
  const merged = mergeGlassReactions(a, b);
  assert.equal(Object.isFrozen(merged), true);
  assert.equal(Object.isFrozen(merged.linear), true);
  assert.equal(Object.isFrozen(merged.angular), true);
  assert.deepEqual(merged, {
    accepted: true,
    frameId: 4,
    ownerGeneration: 1,
    bodyGeneration: 2,
    solverFrameGeneration: 1,
    momentReference: 'solver-origin-v1',
    hostGeneration: a.hostGeneration,
    linear: [1, 0, 1],
    angular: [0.5, 0.25, 1],
  });
  assert.equal(merged.frameId, a.frameId);
  assert.equal(merged.hostGeneration, a.hostGeneration);
});

test('mismatched chronology, generations, moment reference or accepted flag reject', () => {
  const a = snap();
  assert.throws(() => mergeGlassReactions(a, snap({ frameId: 5 })), /frameId mismatch/);
  assert.throws(() => mergeGlassReactions(a, snap({ ownerGeneration: 9 })), /ownerGeneration mismatch/);
  assert.throws(() => mergeGlassReactions(a, snap({ bodyGeneration: 9 })), /bodyGeneration mismatch/);
  assert.throws(() => mergeGlassReactions(a, snap({ solverFrameGeneration: 9 })), /solverFrameGeneration mismatch/);
  assert.throws(() => mergeGlassReactions(a, snap({ momentReference: 'com-v1' })), /momentReference/);
  assert.throws(() => mergeGlassReactions(snap({ accepted: false }), a), /accepted/);
  assert.throws(() => mergeGlassReactions(a, snap({ accepted: false })), /accepted/);
  assert.throws(() => mergeGlassReactions(null, a), /two snapshots/);
});

test('nonfinite components reject before summing', () => {
  const a = snap();
  for (const linear of [[NaN, 0, 0], [0, Infinity, 0], [0, 0, -Infinity]]) {
    assert.throws(() => mergeGlassReactions(snap({ linear }), a), /not finite/);
    assert.throws(() => mergeGlassReactions(a, snap({ linear })), /not finite/);
  }
  assert.throws(() => mergeGlassReactions(snap({ angular: [0, NaN, 0] }), a), /not finite/);
  assert.throws(() => mergeGlassReactions(a, { ...snap(), linear: [0, 0] }), /linear/);
});

test('overflowing finite sums reject without clamping', () => {
  const huge = Math.fround(3.4028234663852886e+38);
  assert.throws(() => mergeGlassReactions(
    snap({ linear: [huge, 0, 0] }),
    snap({ linear: [huge, 0, 0] }),
  ), /overflow/);
  assert.throws(() => mergeGlassReactions(
    snap({ angular: [0, Number.MAX_VALUE, 0] }),
    snap({ angular: [0, Number.MAX_VALUE, 0] }),
  ), /overflow/);
});

test('merge does not mutate caller snapshots or impulse arrays', () => {
  const aLinear = [0.25, -0.5, 0.125], bLinear = [0.75, 0.5, 0.875];
  const aAngular = [1, 0, -2], bAngular = [-0.5, 0.25, 3];
  const a = Object.freeze(snap({ linear: aLinear, angular: aAngular }));
  const b = Object.freeze(snap({ linear: bLinear, angular: bAngular }));
  const beforeA = structuredClone(a), beforeB = structuredClone(b);
  const merged = mergeGlassReactions(a, b);
  assert.throws(() => { merged.linear[0] = 99; });
  assert.deepEqual(merged.linear, [1, 0, 1]);
  assert.deepEqual(a, beforeA);
  assert.deepEqual(b, beforeB);
  assert.deepEqual(aLinear, [0.25, -0.5, 0.125]);
  assert.deepEqual(bLinear, [0.75, 0.5, 0.875]);
  assert.deepEqual(aAngular, [1, 0, -2]);
  assert.deepEqual(bAngular, [-0.5, 0.25, 3]);
});
test('merged fractional GPU impulses retain the downstream f32 ABI',()=>{
  const a={accepted:true,frameId:1,ownerGeneration:1,bodyGeneration:1,solverFrameGeneration:1,
    momentReference:'solver-origin-v1',linear:[Math.fround(.1),Math.fround(.2),0],angular:[Math.fround(.3),0,0]};
  const b={...a,linear:[Math.fround(.2),Math.fround(.1),0],angular:[Math.fround(.1),0,0]};
  const merged=mergeGlassReactions(a,b);
  assert.ok([...merged.linear,...merged.angular].every(v=>Object.is(Math.fround(v),v)));
  assert.equal(merged.linear[0],Math.fround(a.linear[0]+b.linear[0]));
  assert.throws(()=>mergeGlassReactions({...a,hostGeneration:1},{...b,hostGeneration:2}),/hostGeneration/);
});
