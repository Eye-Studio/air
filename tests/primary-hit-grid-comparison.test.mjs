import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {comparePrimaryHitGrids} from '../tools/compare-primary-hit-grids.mjs';
const pair=async height=>Promise.all(['on','off'].map(async mode=>JSON.parse(await readFile(new URL('../docs/evidence/primary-hit-grid-2026-11-03/'+mode+'-'+height+'.json',import.meta.url),'utf8'))));
test('actual 4km grid measures nonzero distance differences, not false equality',async()=>{
  const r=comparePrimaryHitGrids(...await pair(4000));
  assert.equal(r.samples,256);assert.equal(r.maximumDistanceDifferenceMeters,.771728515625);
  assert.equal(r.flagMismatches,0);assert.equal(r.invalidSamples,0);assert.equal(r.maximumAlbedoDifference,.00048828125);
});
test('actual 500m local-terrain grid agrees without claiming all-pixel equality',async()=>{
  const r=comparePrimaryHitGrids(...await pair(500));
  assert.equal(r.maximumDistanceDifferenceMeters,0);assert.equal(r.maximumNormalDifference,0);
  assert.equal(r.maximumAlbedoDifference,0);assert.equal(r.samples,256);
  assert.notEqual(r.bodyPixels[0],r.bodyPixels[1]);assert.match(r.scope,/not all-pixel/);
});
test('wrong admission, camera/sample phase or missing grid rejects; null is not zero',async()=>{
  const original=await pair(4000);
  for(const change of [p=>p[0].view.primarySeed.admitted=false,p=>p[1].view.primarySeed.enabled=true,
    p=>p[1].view.uniforms[107]=4,p=>p[1].view.uniforms[4]++,p=>p[0].stats.bodyDetail.sampleGrid.samples.pop()]){
    const p=structuredClone(original);change(p);assert.throws(()=>comparePrimaryHitGrids(...p));
  }
  const p=structuredClone(original);p[0].stats.bodyDetail.sampleGrid.samples[0].distance=null;
  const r=comparePrimaryHitGrids(...p);assert.equal(r.invalidSamples,1);assert.equal(r.comparableHits,255);
  const badFlag=structuredClone(original);badFlag[0].stats.bodyDetail.sampleGrid.samples[0].flags=.5;
  assert.equal(comparePrimaryHitGrids(...badFlag).invalidSamples,1);
});
