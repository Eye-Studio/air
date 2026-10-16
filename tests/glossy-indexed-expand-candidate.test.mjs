import test from 'node:test';
import assert from 'node:assert/strict';
import { indexedGlossyExpandCandidate } from '../tools/glossy-indexed-expand-candidate.mjs';
import { singleSiteGlossyCandidate } from '../tools/glossy-single-site-candidate.mjs';
import { collectProShaders } from '../tools/export-pro-shaders.mjs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = process.env.AIR_SHADER_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const capture = await collectProShaders(resolve(root));
const production = capture.shaders.find(shader => shader.label === 'pro-glossyExpand').code;
const { loadRayTransport } = await import(pathToFileURL(resolve(root, 'tests/helpers/ray-transport.mjs')));
const { builder, result } = await loadRayTransport('glossy');
const valueExpand = builder.functionRange(result.helpersWGSL, 'glossyStageExpand').text;
const productionStored = production.includes('fn glossyStageExpandStored(')
  ? builder.functionRange(production, 'glossyStageExpandStored').text : null;
let source = (productionStored ? production.replace(productionStored, '') : production).replace('  glossyStageExpandStored(recordIndex);',
  '  let continuation = glossyStageRecords[recordIndex];\n  glossyStageRecords[recordIndex] = glossyStageExpand(continuation);');
if (!source.includes('fn glossyStageExpand(')) source += '\n' + valueExpand;

test('indexed writer reverses exactly to original expansion equations and branches', () => {
  const { code, stored, value } = indexedGlossyExpandCandidate(source);
  const reverse = stored.replace('fn glossyStageExpandStored(recordIndex: u32) {',
    'fn glossyStageExpand(input: GlossyContinuationPixel) -> GlossyContinuationPixel {\n  var pixel = input;')
    .replaceAll('glossyStageRecords[recordIndex]', 'pixel').slice(0, -1) + '  return pixel;\n}';
  assert.equal(reverse, value);
  if (productionStored) {
    const expected = (productionStored.match(/\bglossyExpandSample\(/g) || []).length === 1
      ? singleSiteGlossyCandidate(stored).unified : stored;
    assert.equal(expected, productionStored, 'production writer must match the verified isolated transform');
  }
  assert.doesNotMatch(code, /let continuation = glossyStageRecords\[recordIndex\];/);
  assert.doesNotMatch(code, /glossyStageRecords\[recordIndex\] = glossyStageExpand/);
  assert.match(code, /glossyStageExpandStored\(recordIndex\);/);
  assert.equal(code.replace(stored, value).replace('  glossyStageExpandStored(recordIndex);',
    '  let continuation = glossyStageRecords[recordIndex];\n  glossyStageRecords[recordIndex] = glossyStageExpand(continuation);'), source);
  const main = code.slice(code.lastIndexOf('fn glossyMain('));
  const guard = main.indexOf('if (glossyStageRecords[recordIndex].isGlossy');
  assert.ok(guard >= 0 && guard < main.indexOf('glossyStageExpandStored(recordIndex);'));
});

test('policy drift and repeated transformation fail closed', () => {
  assert.throws(() => indexedGlossyExpandCandidate(source.replace('  var pixel = input;', '  var pixel: GlossyContinuationPixel;')), /policy changed/);
  assert.throws(() => indexedGlossyExpandCandidate(source.replace('  return pixel;', '  return input;')), /policy changed/);
  assert.throws(() => indexedGlossyExpandCandidate(indexedGlossyExpandCandidate(source).code), /policy changed|caller changed/);
});
