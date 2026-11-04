import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createStaticShadowGeometryModule, generateCharacterShadowGeometry } from '../tools/generate-character-shadow-geometry.mjs';

test('committed static geometry module is exactly generated from canonical source', async () => {
  const report = await generateCharacterShadowGeometry({ check: true });
  assert.equal(report.check, true);
  const source = await readFile(new URL('../engine/character/shadow-geometry.generated.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(?:eval|Function)\s*\(|data:text|node:/);
  assert.match(source, /export function createCharacterShadowGeometryBvh/);
  assert.doesNotMatch(source, /if \(!?geometryOnly|export function createCharacterShadowBvh/);
});

test('generator refuses source drift instead of producing silently stale specialization', async () => {
  const source = await readFile(new URL('../engine/character/shadow-bvh.mjs', import.meta.url), 'utf8');
  assert.throws(()=>createStaticShadowGeometryModule(source+'\n'),/pinned/);
  const lf = source.replaceAll('\r\n','\n');
  assert.equal(createStaticShadowGeometryModule(lf),createStaticShadowGeometryModule(lf.replaceAll('\n','\r\n')));
});
