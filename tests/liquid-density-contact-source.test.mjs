import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTACT_REACTION_SOURCE_MARKER,
  specializeContactMotion,
} from '../engine/water/contact-reaction-source.mjs';
import {
  DENSITY_CONTACT_SOURCE_MARKER,
  DENSITY_CONTACT_HELPER_ANCHORS,
  specializeDensityContactHelper,
  assembleDensityContactReaction,
} from '../engine/water/density-contact-source.mjs';

const contact = readFileSync(new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const motion = readFileSync(new URL('../shaders/compute/liquid-motion.wgsl', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');

test('density helper anchors match production liquid-glass-contact.wgsl exactly once', () => {
  assert.equal(DENSITY_CONTACT_HELPER_ANCHORS.length, 5);
  assert.ok(Object.isFrozen(DENSITY_CONTACT_HELPER_ANCHORS));
  for (const anchor of DENSITY_CONTACT_HELPER_ANCHORS) {
    assert.ok(Object.isFrozen(anchor));
    assert.equal(anchor.count, 1);
    assert.equal(contact.split(anchor.needle).length - 1, 1, anchor.id);
    assert.equal(contact.split(anchor.next).length - 1, 0, anchor.id);
  }
  assert.equal(contact.split(DENSITY_CONTACT_SOURCE_MARKER).length - 1, 0);
  assert.equal(contact.split(CONTACT_REACTION_SOURCE_MARKER).length - 1, 0);
});

test('specializeDensityContactHelper weights three events; velocity kills and floor unchanged', () => {
  const out = specializeDensityContactHelper(contact);
  assert.equal(out.split(DENSITY_CONTACT_SOURCE_MARKER).length - 1, 1);
  assert.match(out, /inward \* remaining \* \(1\.0 - hit\.fraction\)/);
  assert.match(out, /inward \* dt \* \(1\.0 - t0\)/);
  assert.match(out, /inward \* dt \* \(1\.0 - absFraction\)/);
  assert.equal(out.split('Density weight tau=1').length - 1, 2);

  assert.equal(out.split('v = v - n * inward;').length - 1, 2);
  assert.equal(out.split('v = v - frame.normal * inward;').length - 1, 2);
  assert.equal(out.split('finalVelocity = finalVelocity - wall.normal * inward;').length - 1, 1);
  assert.equal(out.split('finalVelocity = finalVelocity - bottom.normal * inward;').length - 1, 1);

  assert.doesNotMatch(out, /glassReactionFromInward\(reaction, inward, wall\.normal/);
  assert.doesNotMatch(out, /glassReactionFromInward\(reaction, inward, bottom\.normal/);
  assert.match(out, /\/\/ Floor manifold velocity corrections are excluded from glass reaction\./);
  assert.match(out, /if \(inward < 0\.0\) \{ finalVelocity = finalVelocity - floorN \* inward; \}/);
  assert.equal(out.split('p = hit.position + n * (tolerance * 4.0);').length - 1, 1);
  assert.equal(out.split('p = p + frame.normal * (tolerance * 4.0);').length - 1, 1);
});

test('assembleDensityContactReaction concatenates helper + specializeContactMotion binding8', () => {
  const out = assembleDensityContactReaction(contact, motion);
  assert.equal(out.split(DENSITY_CONTACT_SOURCE_MARKER).length - 1, 1);
  assert.equal(out.split(CONTACT_REACTION_SOURCE_MARKER).length - 1, 1);
  assert.match(out, /Static density CCD only/);
  assert.match(out, /mass\/physicalDt/);
  assert.doesNotMatch(out, /includesPressure/);
  assert.match(out, /@group\(0\) @binding\(8\) var<storage, read_write> contactReaction: array<vec4f>;/);
  assert.match(out, /bitcast<f32>\(motionParameters\.limits\.z\)/);
  assert.match(out, /fn publishContactReaction\(/);
  assert.match(out, /contactMass \* result\.reactionDeltaVelocity/);
  assert.equal(out, assembleDensityContactReaction(contact, motion));

  const motionOnly = specializeContactMotion(motion);
  assert.ok(out.endsWith(motionOnly) || out.includes(motionOnly));
  assert.ok(out.indexOf('inward * remaining * (1.0 - hit.fraction)') < out.indexOf(CONTACT_REACTION_SOURCE_MARKER));
});

test('changed, duplicated, partial, or pre-specialized sources fail closed', () => {
  for (const value of [undefined, '', 42, null]) {
    assert.throws(() => specializeDensityContactHelper(value), /missing source/);
    assert.throws(() => assembleDensityContactReaction(value, motion), /missing source/);
  }
  assert.throws(() => specializeDensityContactHelper(specializeDensityContactHelper(contact)), /already specialized/);
  assert.throws(
    () => assembleDensityContactReaction(specializeDensityContactHelper(contact), motion),
    /already specialized/,
  );
  assert.throws(
    () => specializeDensityContactHelper(`${DENSITY_CONTACT_SOURCE_MARKER}\n${contact}`),
    /already specialized/,
  );
  assert.throws(
    () => specializeDensityContactHelper(contact.replace(
      'reaction = glassReactionFromInward(reaction, inward, n, surfaceSolver);',
      'reaction = glassReactionFromInward(reaction, inward * remaining * (1.0 - hit.fraction), n, surfaceSolver);',
    )),
    /ambiguous specialized residue|changed source anchor count/,
  );
  for (const anchor of DENSITY_CONTACT_HELPER_ANCHORS) {
    assert.throws(
      () => specializeDensityContactHelper(contact.replace(anchor.needle, `changed-${anchor.id}`)),
      /changed source anchor count 1/,
    );
    assert.throws(
      () => specializeDensityContactHelper(contact.replace(anchor.needle, anchor.needle + anchor.needle)),
      /changed source anchor count 1/,
    );
    assert.throws(
      () => specializeDensityContactHelper(contact.replace(anchor.needle, '')),
      /changed source anchor count 1/,
    );
  }
  assert.throws(() => assembleDensityContactReaction(contact, specializeContactMotion(motion)), /already specialized/);
});
