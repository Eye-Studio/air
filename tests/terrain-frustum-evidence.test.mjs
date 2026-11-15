import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {prepareFrustumProbe} from '../tools/terrain-frustum-preparation-probe.mjs';
import {analyzeGrazing} from '../tools/analyze-seeded-terrain-grazing.mjs';
import {buildViewLodRayFixture} from '../tools/helpers/view-lod-ray-fixture.mjs';
import {checkRasterSeedTerrain} from '../tools/helpers/raster-seed-terrain-result.mjs';
const json=n=>JSON.parse(readFileSync(new URL('../docs/evidence/'+n,import.meta.url)));
const digest=b=>createHash('sha256').update(b).digest('hex');
const parentBytes=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url)),parent=unzipSync(parentBytes);
const bytes=readFileSync(new URL('../docs/evidence/raster-seed-frustum-20261115.zip',import.meta.url));
assert.equal(digest(bytes),'eac5d1eaa6fab7228f4ba87b1e80a0fa9b6ab9317a124b44ce111d3787d6a081');
const files=unzipSync(bytes),manifest=JSON.parse(Buffer.from(files['manifest.json']));
assert.equal(digest(parentBytes),manifest.inheritedArchiveSHA256);
const read=n=>Buffer.from(files[n]??parent[n]);
for(const[n,hash]of Object.entries(manifest.references))assert.equal(digest(read(n)),hash);

test('grazing rejection discards most coverage without restoring 5cm depth agreement',()=>{
  const u=new Float32Array(Uint8Array.from(parent['probe/uniforms.bin']).buffer);
  const report=analyzeGrazing(u,Buffer.from(parent['probe/canonical.bin']),Buffer.from(parent['probe/covered.bin']));
  const archived=json('raster-seed-grazing-20261115.json');
  assert.equal(archived.archiveSHA256,digest(parentBytes));
  for(const[k,v]of Object.entries(report))assert.deepEqual(v,archived[k]);
  const row=report.rows.find(r=>r.minCosine===.5);assert.ok(row.retainedFraction<.05&&row.maxDepthDifference>.1);
});

test('guarded frustum preserves visible 5cm targets within unchanged inclusive preparation budget',()=>{
  const {report,result,policy}=prepareFrustumProbe();assert.deepEqual(report,json('terrain-frustum-preparation-20261115.json'));
  assert.equal(result.status,'sampled-local-target-met');assert.equal(result.totalSampleCalls,99605);
  assert.equal(result.validation.samples,20604);assert.equal(result.validation.aboveTarget,0);
  assert.equal(report.baseline.exactCacheHits,2);assert.equal(result.tile.metadata.minimumLimitTriangles,6506);
  const {positions,indices}=result.tile.mesh;
  for(let t=0;t<indices.length/3;t++){
    const triangle=Array.from({length:3},(_,j)=>Array.from(positions.subarray(indices[t*3+j]*3,indices[t*3+j]*3+3)));
    assert.equal(policy({triangle,frame:result.tile.frame}),result.tile.triangleErrorLimits[t]);
  }
});

test('actual GPU frustum tile rebuilds and retains primary coverage/normal/placement gates',async()=>{
  const f=await buildViewLodRayFixture({errorPolicy:'frustum'}),owner=JSON.parse(read('owner.json')),report=JSON.parse(read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.deepEqual(report.errors,[]);
  assert.equal(read('terrain-frustum-error.mjs').toString(),readFileSync(new URL('../engine/world/terrain-frustum-error.mjs',import.meta.url),'utf8'));
  for(const k of ['positions','normals','uvs','indices'])assert.ok(read('probe/'+k+'.bin').equals(Buffer.from(f.tile.mesh[k].buffer)));
  const result=checkRasterSeedTerrain({...f.metadata.view,references:f.metadata.references,input:f.input},
    read('probe/canonical.bin'),read('probe/fallback.bin'),read('probe/covered.bin'));
  for(const[k,v]of Object.entries(result))assert.deepEqual(v,report[k]);
  assert.equal(result.changedPixels,113473);assert.ok(result.maxDepthDifference>1&&result.maxDepthDifference<1.1);
  assert.equal(result.ordinaryAccepted,false);
});
