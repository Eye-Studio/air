import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result } = await loadRayTransport('glass');

test('production compose reads indexed storage without full continuation values', () => {
  const main = builder.functionRange(result.files['glass-compose.wgsl'], 'glassMain').text;
  assert.match(main, /continuationComposeStored\(recordIndex\)/);
  assert.doesNotMatch(main, /continuationCompose\(glassStageRecords/);
  assert.equal(result.manifest.bytesPerPixel, 3024);
});

test('stored helpers preserve every operation of both value oracles', () => {
  const leg = builder.functionRange(result.helpersWGSL, 'continuationComposeStoredLeg').text;
  assert.equal(leg.replace('fn continuationComposeStoredLeg(recordIndex: u32, legIndex: u32, leg: GlassStageLeg)',
    'fn continuationComposeLeg(leg: GlassStageLeg, parent: GlassContinuationParent)')
    .replaceAll('glassStageRecords[recordIndex].parents[legIndex]', 'parent'),
  builder.functionRange(result.helpersWGSL, 'continuationComposeLeg').text);
  const outer = builder.functionRange(result.helpersWGSL, 'continuationComposeStored').text;
  assert.equal(outer.replace('fn continuationComposeStored(recordIndex: u32)',
    'fn continuationCompose(record: GlassContinuationPixel)')
    .replace('continuationComposeStoredLeg(recordIndex, legIndex, leg)', 'continuationComposeLeg(leg, record.parents[legIndex])')
    .replaceAll('glassStageRecords[recordIndex].', 'record.'),
  builder.functionRange(result.helpersWGSL, 'continuationCompose').text);
});
