import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function shader() {
  const context={window:{}};
  for(const file of ['ray-header.js','character.js']) vm.runInNewContext(
    readFileSync(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),context);
  return context.window.EngineCharacterShaders.surface;
}
test('opaque fabric cannot sample the scene copy; only visor reflects',()=>{
  const source=shader();
  const lighting=source.slice(source.indexOf('  let R = reflect'),source.indexOf('  let localSpecPow'));
  assert.doesNotMatch(lighting,/worldPos \+ R \* 0\.12|sceneUV|textureSample/);
  assert.match(lighting,/if \(visorMask > 0\.01\) \{\s*let reflected = characterReflectedScene/);
  assert.match(lighting,/color \+= radiance \* fresnel \* visorMask/);
  assert.match(lighting,/diffuse \* \(1\.0 - visorMask \* 0\.98\)/);
  const host=readFileSync(new URL('../rhi/character-pass.js',import.meta.url),'utf8');
  const begin=host.indexOf('async function ensurePipeline');
  const end=host.indexOf('const shadowModule =',begin);
  assert.ok(begin >= 0 && end > begin,'surface pipeline source boundary required');
  const pro=host.slice(begin,end);
  assert.match(pro,/character-pro-hdr/);
  assert.doesNotMatch(pro,/blend:/,'opaque raster output must not alpha-blend the background');
});
test('reflected scene is accepted only after depth crossing and refinement',()=>{
  const source=shader();
  assert.match(source,/previous\.x < 0\.0 && depth\.x >= 0\.0/);
  assert.match(source,/refine < 6/);
  assert.match(source,/error\.x > 0\.03 \+ error\.y \* 0\.002/);
  assert.match(source,/clip\.w <= 1e-4/);
  assert.match(source,/textureSampleLevel\(sceneColor, sceneSampler, uv, 0\.0\)/);
  assert.doesNotMatch(source,/0\.35 \+ u\.sunDir\.w \* 0\.08/,'no always-bright pseudo-sky reflection');
});
