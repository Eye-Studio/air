import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { singleSiteGlossyCandidate } from '../tools/glossy-single-site-candidate.mjs';

const root = process.env.AIR_SHADER_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const { loadRayTransport } = await import(pathToFileURL(resolve(root, 'tests/helpers/ray-transport.mjs')));
const { builder, result } = await loadRayTransport('glossy');
const value = builder.functionRange(result.helpersWGSL, 'glossyStageExpand').text;
const header = 'fn glossyStageExpand(input: GlossyContinuationPixel) -> GlossyContinuationPixel {\n  var pixel = input;';
const tail = '  return pixel;\n}';
const indexed = 'fn glossyStageExpandStored(recordIndex: u32) {'
  + value.slice(header.length, -tail.length).replace(/\bpixel\b/g, 'glossyStageRecords[recordIndex]') + '}';

test('actual production matches isolated single-site transformation with unchanged helper and ABI', () => {
  const candidate = singleSiteGlossyCandidate(indexed);
  const expand = result.files['glossy-expand.wgsl'];
  assert.equal(builder.functionRange(expand, 'glossyStageExpandStored').text, candidate.unified);
  assert.equal((candidate.unified.match(/\bglossyExpandSample\(/g) || []).length, 1);
  assert.equal(builder.functionRange(expand, 'glossyExpandSample').text,
    builder.functionRange(result.helpersWGSL, 'glossyExpandSample').text);
  assert.equal(result.manifest.bytesPerPixel, 5344);
  assert.match(candidate.unified, /var rayCount = 1;[\s\S]*for \(var i = 0; i < rayCount;/);
  assert.ok(candidate.unified.indexOf('samples[i] = sample') < candidate.unified.indexOf('if (i == 0)'));
  assert.match(candidate.unified, /if \(i > 0\) \{[\s\S]*w = 0\.85;[\s\S]*useApprox = 1\.0;/);
  assert.match(candidate.unified, /if \(u\.flags1\.y > 1\.5\) \{ w = 0\.8; \}/);
  assert.match(candidate.unified, /if \(blurAmount >= 0\.001\) \{ rayCount = 1 \+ samples; \}/);
});

test('single-site transform preserves exact center and offset policy fragments', () => {
  const { centerBody, direction } = singleSiteGlossyCandidate(indexed);
  assert.match(centerBody, /maxReflDist \* 0\.75/);
  assert.match(centerBody, /maxReflDist \* 1\.10/);
  assert.match(direction, /fi \* 13\.1, fi \* 7\.7/);
  assert.match(direction, /let d = blurDisk3\(oi\)/);
  assert.match(direction, /u\.flags1\.y < 1\.5/);
  assert.doesNotMatch(direction, /glossyExpandSample|samples\[/);
});

test('changed or repeated source transformations reject instead of guessing', () => {
  for (const changed of [indexed.replace('  for (var i = 1;', '  for (var i = 2;'),
    indexed.replace('  var rayCount = 1;', '  var rayCount = 2;'),
    singleSiteGlossyCandidate(indexed).code]) {
    assert.throws(() => singleSiteGlossyCandidate(changed), /changed/);
  }
});
