import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.window ??= {};
const { createTerrainPrimaryQa } = await import('../env/browser/terrain-primary-qa.mjs');

test('ordinary URLs, missing precision admission and other scenes do no preparation', async () => {
  for (const args of [{enabled:true,scene:'earth',search:''},
    {enabled:false,scene:'earth',search:'?terrainPrimary=1'},
    {enabled:true,scene:'lab-room',search:'?terrainPrimary=1'}]) {
    assert.equal(await createTerrainPrimaryQa(args),null);
  }
  await assert.rejects(createTerrainPrimaryQa({enabled:true,scene:'earth',search:'?terrainPrimary=1'}),/resident triangle/);
});
test('application gates QA, captures current patch and disposes on scene teardown', () => {
  const source = readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  assert.match(source,/if\(precisionQA&&framePerfEnabled&&new URLSearchParams\(location.search\).get\('terrainPrimary'\)===\x271\x27\)/);
  assert.match(source,/terrainPrimaryQa\?\.captureFrame\(terrainPatch\)/);
  assert.match(source,/terrainPrimaryQa\?\.dispose\(\);terrainPrimaryQa=null/);
});

test('prepared QA withdraws the layer when residency identity changes or scene closes', async () => {
  const patch = { anchor:{lon:0}, frame:{origin:{x:0,y:0,z:0},east:{x:1,y:0,z:0},up:{x:0,y:1,z:0},south:{x:0,y:0,z:1}},
    mesh:{positions:new Float64Array([0,0,0,1,0,0,0,0,1]),normals:new Float32Array([0,1,0,0,1,0,0,1,0]),indices:new Uint32Array([0,2,1])},
    localToWorld: p => p };
  let uploads=0;
  const qa=await createTerrainPrimaryQa({enabled:true,scene:'earth',search:'?terrainPrimary=1',patch,
    world:{worldToGeodetic:p=>({lat:p.z,lon:p.x})},body:{center:{x:0,y:0,z:0}},math:{},colorURL:'assets/scene-selected-day.jpg',
    rhi:{async uploadPrimaryMesh(_mesh,options){assert.equal(options.colorURL,'assets/scene-selected-day.jpg');uploads++;return{};}}});
  assert.equal(uploads,1); const frame=qa.captureFrame(patch);assert.ok(frame);frame.discard();
  assert.equal(qa.captureFrame({...patch}),null);
  qa.dispose();qa.dispose();assert.equal(qa.captureFrame(patch),null);
});
