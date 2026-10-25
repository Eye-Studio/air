import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildGlossyExpansionFixture } from '../tools/glossy-expansion-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildGlossyExpansionFixture();
test('glossy fixture retains production ABI and exact tiled stage bodies', async () => {
  const { builder, result } = await loadRayTransport('glossy');
  const tiled=builder.createTiledGlossyTransport(result);
  assert.equal(fixture.stride,5344);
  assert.deepEqual(fixture.dispatchZ,[1,1,5,6,1,1]);
  for(const [i,stage] of ['prepare','center','rays','expand'].entries()){
    const original=builder.functionRange(tiled.files[`glossy-${stage}.wgsl`],'glossyMain').text;
    const actual=builder.functionRange(fixture.shaders[i],'glossyMain').text
      .replace('{\n initFixture();','{').replace('fixtureStaged(pixel)','textureLoad(fxTemp, pixel)');
    assert.equal(actual,original);
  }
  assert.ok(fixture.shaders[4].includes(builder.functionRange(result.helpersWGSL,'glossyStageExpand').text));
  for(const i of [3,4])assert.ok(fixture.shaders[i].includes(builder.functionRange(result.helpersWGSL,'glossyExpandSample').text));
  assert.equal(new Set(fixture.semanticWords).size,fixture.semanticWords.length);
  assert.ok(fixture.semanticWords.every(w=>Number.isInteger(w)&&w>=0&&w<fixture.stride/4));
  assert.equal(fixture.cases.length,12);
  assert.notEqual(fixture.width%fixture.tileWidth,0);
  assert.notEqual(fixture.height%fixture.tileHeight,0);
});
test('browser harness requires numerical, ownership and omission witnesses',()=>{
  const html=readFileSync(new URL('./glossy-expansion-gpu.html',import.meta.url),'utf8');
  for(const marker of ['Ownership','Nonfinite serial reference','control not detected','Missing ray counts','Missing water entering/exiting/TIR','popErrorScope','uncapturederror','device.lost','0x7fc00001'])assert.ok(html.includes(marker),marker);
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  new AsyncFunction(html.match(/<script type="module">([\s\S]*)<\/script>/)[1]);
});
const validator=process.env.AIR_WGSL_VALIDATOR;
test('all six glossy fixture modules pass actual Naga CPU validation',{
  skip:validator&&existsSync(validator)?false:'Set AIR_WGSL_VALIDATOR to run Naga',
},()=>{
  for(const [i,source] of fixture.shaders.entries()){
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,`${fixture.stages[i]}: ${result.stdout}${result.stderr}`);
  }
});
