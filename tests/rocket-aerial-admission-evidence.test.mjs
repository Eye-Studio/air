import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {estimateAerialBodyCoverage} from '../engine/render/aerial-body-coverage.mjs';
import {chooseAerialField} from '../engine/render/aerial-field-policy.mjs';

test('recorded ordinary Rocket camera passes existing field COST admission, not transport quality',async()=>{
  const report=JSON.parse(await readFile(new URL('../docs/evidence/rocket-ui-recheck-20261114/current-source-ready.json',import.meta.url),'utf8'));
  const w=new Float32Array(Uint32Array.from(report.encodedView.words).buffer);
  const vector=i=>({x:w[i],y:w[i+1],z:w[i+2]});
  const coverage=estimateAerialBodyCoverage({camera:vector(4),center:vector(56),radius:w[89],
    forward:vector(72),right:vector(76),up:vector(80),fov:w[7],width:w[0],height:w[1],coverageSampleIndex:1});
  assert.equal(coverage.fraction,.75);assert.equal(coverage.includedCells,48);
  assert.equal(chooseAerialField({enabled:true,prepared:true,cameraHeight:w[59],atmosphereThickness:w[48],
    atmosphereEnabled:w[46]>=.5,cloudsEnabled:w[64]>.5,waterEnabled:false,worldRadius:w[89],bodyCoverage:coverage.fraction}),true);
  assert.equal(report.renderer.reliefSource.current,'point-pair-v3-v4');
});
