import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildSurfaceProbeSource } from '../qa/character-full-surface.mjs';

test('surface QA executes original Hit/material/UV functions and a full-triangle reference', () => {
  const window = {};
  for (const name of ['ray-header','ray-character']) {
    vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url),'utf8'),{window});
  }
  const header=window.EngineShaderChunks.webgpuRay.createRayHeaderWGSL(1);
  const character=window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
  const probe=buildSurfaceProbeSource(header,character);
  for(const name of ['characterBvhQueryDetailed','characterSurfaceHitFromTriangle','traceCharacter','applyCharacterNormal']) {
    const start=character.indexOf(`fn ${name}(`),next=character.indexOf('\nfn ',start+3);
    assert.ok(probe.includes(character.slice(start,next<0?character.length:next)));
  }
  assert.ok(probe.includes('let h=traceCharacter(u.eye.xyz,rd);'));
  assert.doesNotMatch(probe,/intersectCapsule|characterShadowFallback/);
  const runner=readFileSync(new URL('../qa/character-full-surface.mjs',import.meta.url),'utf8');
  assert.match(runner,/render\(packet.triCount,true\)/);
  assert.match(runner,/render\(-1,true\)/);
  assert.match(runner,/flipY:maps.flipY/);
  assert.match(runner,/error<\.0001/);
  assert.throws(()=>buildSurfaceProbeSource('',''),/shared surface functions missing/);
});
