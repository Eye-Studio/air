import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { preparedGlassResolveCandidate } from '../tools/glass-prepared-resolve-candidate.mjs';

const root = process.env.AIR_SHADER_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const { loadRayTransport } = await import(pathToFileURL(resolve(root, 'tests/helpers/ray-transport.mjs')));
const { builder, source, result } = await loadRayTransport('glass');
const value = builder.functionRange(result.helpersWGSL, 'continuationExpand').text;
const isolated = preparedGlassResolveCandidate(value + '\nfn candidateCaller() { let p = continuationExpand(glassStageRecords[recordIndex].base.legs[legIndex]); }');

test('prepared helper preserves entire value algorithm except conditional query reuse', () => {
  const prepared = builder.functionRange(result.files['glass-expand.wgsl'], 'continuationExpandPrepared').text;
  assert.equal(prepared, isolated.prepared);
  const reversed = prepared.replace('fn continuationExpandPrepared(leg: GlassStageLeg, alreadyResolved: bool)', 'fn continuationExpand(leg: GlassStageLeg)')
    .replace('    if (!alreadyResolved) { resolved = resolveSceneHit(leg.ro, leg.rd, 1.0); }', '    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);');
  assert.equal(reversed, value);
  assert.match(prepared, /leg\.hit\.t <= 0\.0/);
  assert.match(prepared, /if \(resolved\.t < 0\.0\) \{ parent\.skipAtm = 1\.0; \}/);
  assert.match(prepared, /dist = resolved\.t;/);
  const main = builder.functionRange(result.files['glass-expand.wgsl'], 'glassMain').text;
  assert.match(main, /continuationExpandSparse\(recordIndex, legIndex, glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\], legIndex == 0u\)/);
  assert.ok(main.indexOf('base.isGlass') < main.indexOf('continuationExpandSparse('));
  assert.equal(result.manifest.bytesPerPixel, 3024);
});

test('producer ray/result provenance mutations fail closed', () => {
  for (const [before, after] of [
    ['let behind = resolveSceneHit(exitRo, exitDir, 1.0);', 'let behind = resolveSceneHit(exitRo, exitDir, 0.0);'],
    ['prep.behind = behind;', 'prep.behind = makeHit();'],
    ['prep.exitRo = exitRo;', 'prep.exitRo = exitRo + vec3f(0.01);'],
    ['legRo = prep.exitRo;', 'legRo = ro;'],
    ['legRd = prep.exitDir;', 'legRd = rd;'],
    ['legHit = prep.behind;', 'legHit = hit;'],
    ['    color = color + glassShadeLeg(', '    legRo = ro;\n    color = color + glassShadeLeg('],
    ['    color = color + glassShadeLeg(', '    mutateRay(&legRo);\n    color = color + glassShadeLeg('],
  ]) {
    const mutated = source.replace(before, after);
    assert.notEqual(mutated, source);
    assert.throws(() => builder.generateGlassContinuations(mutated), /provenance|compose changed|policy changed/i);
  }
});

test('base ownership assertion distinguishes writes from comparison arguments', () => {
  const writes = /\.base\.[^;\n]*(?<![=!<>])=(?!=)/;
  for (const statement of ['r.base.isGlass = 0.0;', 'r.base.legCount += 1.0;', 'r.base.legs[i].hit.t = 3.0;']) assert.match(statement, writes);
  for (const statement of ['expand(r.base.legs[i], i == 0u);', 'if (r.base.legCount >= 1.0) { return; }']) assert.doesNotMatch(statement, writes);
});
