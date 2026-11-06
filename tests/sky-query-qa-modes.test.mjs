import test from 'node:test';
import assert from 'node:assert/strict';
import { skyQueryQaModes, skyQueryDawnOptions, skyQueryFirstFusedModes } from '../tools/sky-query-color-dawn-qa.mjs';

test('first fused QA differs only at the intended root/volume control', () => {
  const modes = skyQueryFirstFusedModes();
  assert.deepEqual(Object.keys(modes), ['reference', 'candidate', 'firstFused', 'firstFusedOmit', 'firstFusedBadVolume']);
  assert.deepEqual(modes.candidate, skyQueryQaModes().candidate);
  assert.deepEqual(modes.firstFusedOmit, { ...modes.firstFused, firstFused: 'fusedFirstOmit' });
  assert.deepEqual(modes.firstFusedBadVolume, { ...modes.firstFused, volume: 'badVolume' });
  assert.equal(modes.firstFused.compact, undefined);
});

test('backend labels are opt-in and never alter shader optimization or validation', () => {
  assert.deepEqual(skyQueryDawnOptions(), ['backend=d3d12']);
  assert.deepEqual(skyQueryDawnOptions(true), ['backend=d3d12',
    'enable-dawn-features=use_user_defined_labels_in_backend']);
  assert.throws(() => skyQueryDawnOptions('true'), /Boolean/);
});

test('compact QA graphs differ only at the intended counterfactual stage', () => {
  const modes = skyQueryQaModes();
  assert.deepEqual(modes.compact, { first: 'compactFirst', root: 'root', volume: 'compactVolume',
    color: 'compactColor', compact: true, firstFinalize: 'compactFinalize', volumeFinalize: 'compactFinalize' });
  for (const [name, key, value] of [['compactOmit', 'root', 'omitFirstRoot'],
    ['compactBadVolume', 'volume', 'compactBadVolume'], ['compactNoFinalize', 'firstFinalize', 'compactNoFinalize'],
    ['compactOverflow', 'first', 'compactOverflow']]) {
    assert.deepEqual(modes[name], { ...modes.compact, [key]: value });
  }
});

test('ordinary reference and earlier QA graph contracts stay direct and independent', () => {
  const modes = skyQueryQaModes();
  assert.deepEqual(modes.reference, { reference: true, color: 'reference' });
  assert.deepEqual(modes.candidate, { first: 'first', root: 'root', volume: 'volume', color: 'color' });
  assert.deepEqual(modes.coherent, { ...modes.candidate, first: 'coherentFirst', volume: 'coherentVolume', color: 'coherentColor' });
  assert.deepEqual(modes.sharedSun, { ...modes.coherent, first: 'sharedFirst', color: 'sharedColor' });
  modes.compact.root = 'changed';
  assert.equal(modes.compactOmit.root, 'omitFirstRoot');
  assert.equal(skyQueryQaModes().compact.root, 'root');
});
