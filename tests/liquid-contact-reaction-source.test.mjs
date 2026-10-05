import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTACT_REACTION_SOURCE_MARKER,
  CONTACT_REACTION_MOTION_ANCHORS,
  CONTACT_REACTION_FRAME_ANCHORS,
  specializeContactMotion,
  specializeContactFrame,
} from '../engine/water/contact-reaction-source.mjs';

const motion = readFileSync(new URL('../shaders/compute/liquid-motion.wgsl', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const frame = readFileSync(new URL('../shaders/compute/liquid-frame.wgsl', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');

function indexOfFn(source, name) {
  const at = source.indexOf(`fn ${name}(`);
  assert.ok(at >= 0, `missing ${name}`);
  return at;
}

test('motion anchors match production liquid-motion.wgsl exactly once', () => {
  assert.equal(CONTACT_REACTION_MOTION_ANCHORS.length, 5);
  assert.ok(Object.isFrozen(CONTACT_REACTION_MOTION_ANCHORS));
  for (const anchor of CONTACT_REACTION_MOTION_ANCHORS) {
    assert.ok(Object.isFrozen(anchor));
    assert.equal(anchor.count, 1);
    assert.equal(motion.split(anchor.needle).length - 1, 1);
    assert.equal(motion.split(anchor.next).length - 1, 0);
  }
  assert.equal(motion.split(CONTACT_REACTION_SOURCE_MARKER).length - 1, 0);
  assert.equal(motion.split('@group(0) @binding(8)').length - 1, 0);
});

test('frame anchors match production liquid-frame.wgsl exactly once', () => {
  assert.equal(CONTACT_REACTION_FRAME_ANCHORS.length, 4);
  assert.ok(Object.isFrozen(CONTACT_REACTION_FRAME_ANCHORS));
  for (const anchor of CONTACT_REACTION_FRAME_ANCHORS) {
    assert.ok(Object.isFrozen(anchor));
    assert.equal(anchor.count, 1);
    assert.equal(frame.split(anchor.needle).length - 1, 1);
    assert.equal(frame.split(anchor.next).length - 1, 0);
  }
  assert.equal(frame.split(CONTACT_REACTION_SOURCE_MARKER).length - 1, 0);
});

test('specializeContactMotion preserves base ABI and injects binding8 accumulate+publish', () => {
  const out = specializeContactMotion(motion);
  assert.equal(out.split(CONTACT_REACTION_SOURCE_MARKER).length - 1, 1);
  for (let b = 0; b <= 7; b++) {
    assert.equal(out.split(`@group(0) @binding(${b})`).length - 1, 1);
  }
  assert.match(out, /@group\(0\) @binding\(8\) var<storage, read_write> contactReaction: array<vec4f>;/);
  assert.match(out, /bitcast<f32>\(motionParameters\.limits\.z\)/);
  assert.match(out, /motionParameters\.limits\.w == 0u/);
  assert.match(out, /arrayLength\(&contactReaction\) >= \(n \* 2u\)/);
  assert.match(out, /contactMass \* result\.reactionDeltaVelocity/);
  assert.match(out, /contactMass \* result\.reactionMoment/);
  assert.match(out, /fn publishContactReaction\(/);
  assert.match(out, /never set sticky/);

  const predict = indexOfFn(out, 'predictLiquid');
  const accum = out.indexOf('contactReaction[reactionBase] = sumJ;');
  const candidates = out.indexOf('motionCandidates[i] = vec4f(result.position', predict);
  const publish = indexOfFn(out, 'publishContactReaction');
  const commit = indexOfFn(out, 'commitMotion');
  assert.ok(accum > predict);
  assert.ok(accum < candidates);
  assert.ok(publish > commit);
  assert.ok(out.indexOf('dt == 0.0') < accum);
  assert.doesNotMatch(out, /contactJ \* dt|contactK \* dt|\/ dt/);
});

test('specializeContactFrame injects after terminal projection; skips density pseudo-time', () => {
  const out = specializeContactFrame(frame);
  assert.equal(out.split(CONTACT_REACTION_SOURCE_MARKER).length - 1, 1);
  for (let b = 0; b <= 7; b++) {
    assert.equal(out.split(`@group(0) @binding(${b})`).length - 1, 1);
  }
  assert.match(out, /@group\(0\) @binding\(8\) var<storage, read_write> contactReaction: array<vec4f>;/);
  assert.match(out, /bitcast<f32>\(frameParameters\.limits\.z\)/);
  assert.match(out, /frameParameters\.limits\.w == 0u/);
  assert.doesNotMatch(out, /fn publishContactReaction\(/);

  const reconstruct = indexOfFn(out, 'reconstructVelocity');
  const project = out.indexOf('liquidWorldProjectFinalVelocity(', reconstruct);
  const accum = out.indexOf('contactReaction[reactionBase] = sumJ;', reconstruct);
  const trial = out.indexOf('trialVelocities[i] = vec4f(result.velocity', reconstruct);
  assert.ok(project > reconstruct);
  assert.ok(accum > project);
  assert.ok(accum < trial);

  const prepStart = indexOfFn(out, 'prepareCorrection');
  const prepEnd = out.indexOf('\n@compute', prepStart + 1);
  const prepBody = out.slice(prepStart, prepEnd);
  assert.doesNotMatch(prepBody, /contactReaction/);
  assert.match(out.slice(reconstruct, trial), /dt == 0\.0/);
});

test('changed, duplicated, or pre-specialized markers fail closed', () => {
  for (const value of [undefined, '', 42, null]) {
    assert.throws(() => specializeContactMotion(value), /missing source/);
    assert.throws(() => specializeContactFrame(value), /missing source/);
  }
  assert.throws(() => specializeContactMotion(specializeContactMotion(motion)), /already specialized/);
  assert.throws(() => specializeContactFrame(specializeContactFrame(frame)), /already specialized/);
  assert.throws(
    () => specializeContactMotion(motion + `\n${CONTACT_REACTION_SOURCE_MARKER}\n`),
    /already specialized/,
  );
  for (const anchor of CONTACT_REACTION_MOTION_ANCHORS) {
    assert.throws(
      () => specializeContactMotion(motion.replace(anchor.needle, `changed-${anchor.id}`)),
      /changed source anchor count 1/,
    );
    assert.throws(
      () => specializeContactMotion(motion.replace(anchor.needle, anchor.needle + anchor.needle)),
      /changed source anchor count 1/,
    );
    assert.throws(
      () => specializeContactMotion(motion.replace(anchor.needle, '')),
      /changed source anchor count 1/,
    );
  }
  for (const anchor of CONTACT_REACTION_FRAME_ANCHORS) {
    assert.throws(
      () => specializeContactFrame(frame.replace(anchor.needle, `changed-${anchor.id}`)),
      /changed source anchor count 1/,
    );
    assert.throws(
      () => specializeContactFrame(frame.replace(anchor.needle, anchor.needle + anchor.needle)),
      /changed source anchor count 1/,
    );
  }
});
