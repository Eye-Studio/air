import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { sparseGlassParentCandidate } from '../tools/glass-sparse-parent-candidate.mjs';

const root = process.env.AIR_SHADER_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const { loadRayTransport } = await import(pathToFileURL(resolve(root, 'tests/helpers/ray-transport.mjs')));
const { result, builder } = await loadRayTransport('glass');
const generated = result.files['glass-expand.wgsl'];
let source = generated;
if (generated.includes('fn continuationExpandSparse(')) {
  const range = builder.functionRange(generated, 'continuationExpandSparse');
  source = (generated.slice(0, range.start) + generated.slice(range.end)).replace(
    'continuationExpandSparse(recordIndex, legIndex, glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);',
    'glassStageRecords[recordIndex].parents[legIndex] = continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);');
}

test('sparse writer reverses to complete unchanged prepared value algorithm', () => {
  const c = sparseGlassParentCandidate(source);
  if (generated.includes('fn continuationExpandSparse(')) {
    assert.equal(builder.functionRange(generated, 'continuationExpandSparse').text, c.sparse);
    assert.ok(!result.files['glass-compose.wgsl'].includes('fn continuationExpandSparse('));
  }
  const reversed = c.sparse
    .replace('fn continuationExpandSparse(recordIndex: u32, legIndex: u32, leg: GlassStageLeg, alreadyResolved: bool)',
      'fn continuationExpandPrepared(leg: GlassStageLeg, alreadyResolved: bool) -> GlassContinuationParent')
    .replace(c.reset, '  var parent: GlassContinuationParent;')
    .replaceAll(c.target + '.', 'parent.')
    .replace(/\n\}$/, '\n  return parent;\n}');
  assert.equal(reversed, c.original);
  assert.equal(c.code.replace('\n' + c.sparse + '\n', '').replace(c.sparseCall, c.call), source);
  for (const field of ['skipAtm', 'waterMode', 'exiting', 'fresnel']) assert.ok(c.reset.includes('.' + field + ' = 0.0;'));
  assert.doesNotMatch(c.sparse, /GlassContinuationParent\(\)|var parent/);
  assert.equal(builder.functionRange(c.code, 'continuationExpandPrepared').text, c.original);
  assert.equal(result.manifest.bytesPerPixel, 3024);
});

test('sparse transform rejects changed return and caller shapes', () => {
  const prepared = builder.functionRange(source, 'continuationExpandPrepared').text;
  assert.throws(() => sparseGlassParentCandidate(source.replace(prepared,
    prepared.replace('  return parent;', '  return GlassContinuationParent();'))), /policy changed/);
  assert.throws(() => sparseGlassParentCandidate(source.replace('legIndex == 0u);', 'false);')), /caller changed/);
});
