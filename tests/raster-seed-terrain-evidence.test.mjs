import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildViewLodRayFixture} from '../tools/helpers/view-lod-ray-fixture.mjs';
import {rasterFrame} from '../tools/view-lod-raster-gpu.mjs';
import {checkRasterSeedTerrain} from '../tools/helpers/raster-seed-terrain-result.mjs';
const zip=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'8b00d93566c84c003dcccfdcbac26806f795f963354fc3b076f824f9a9d23b15');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n)),f=await buildViewLodRayFixture();
const descriptor={...f.metadata.view,references:f.metadata.references,input:f.input};
const buffers=()=>['canonical','fallback','covered'].map(n=>read('probe/'+n+'.bin'));

test('actual terrain seed GPU inputs rebuild from the qualified view and packed field',async()=>{
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(owner.killError,null);assert.deepEqual(json('probe/report.json').errors,[]);
  assert.ok(read('probe/field.bin').equals(f.field));
  for(const k of ['positions','normals','uvs','indices'])assert.ok(read('probe/'+k+'.bin').equals(Buffer.from(f.tile.mesh[k].buffer)));
  assert.ok(read('probe/raster-frame.bin').equals(Buffer.from((await rasterFrame(f)).buffer)));
  const u=new Float32Array(Uint8Array.from(f.uniforms).buffer),v=f.metadata.view;
  u.set([v.width,v.height,0,0]);u[7]=v.fov;u[10]=0;u[107]=0;
  for(const at of [27,31,88,90,98])u[at]=0;
  u.set(v.forward,72);u.set(v.right,76);u.set(v.up,80);
  assert.ok(read('probe/uniforms.bin').equals(Buffer.from(u.buffer)));
});

test('real terrain owner retains canonical fallback, untouched MRTs and raster placement',()=>{
  const result=checkRasterSeedTerrain(descriptor,...buffers()),report=json('probe/report.json');
  for(const[k,v]of Object.entries(result))assert.deepEqual(v,report[k]);
  assert.equal(result.changedPixels,113471);assert.equal(result.unchangedPixels,50369);
  assert.equal(result.referenceHits,130);assert.ok(result.maxDepthDifference>4);
  assert.equal(result.ordinaryAccepted,false);
});

test('nonfinite normals, changed uncovered material and corrupted fallback reject',()=>{
  const args=buffers();args[2].writeFloatLE(NaN,0);assert.throws(()=>checkRasterSeedTerrain(descriptor,...args));
  const fallback=buffers();fallback[1][0]^=1;assert.throws(()=>checkRasterSeedTerrain(descriptor,...fallback));
  const material=buffers();material[2][512*320*16]^=1;assert.throws(()=>checkRasterSeedTerrain(descriptor,...material));
});
