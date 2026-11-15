import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
import {buildViewLodRayFixture} from '../tools/helpers/view-lod-ray-fixture.mjs';
import {rasterFrame,checkViewLodRaster} from '../tools/view-lod-raster-gpu.mjs';
import {createRigidPrimaryWGSL} from '../shaders/webgpu/rigid-primary.mjs';
const zip=readFileSync(new URL('../docs/evidence/view-lod-raster-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'9363148c15a6b63be3bea7ee2210b5053f855bb88cf1bf60135312cc19c86b2b');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const f=await buildViewLodRayFixture(),report=json('probe/report.json');
test('actual view raster authenticates shared shader, generation geometry and camera',async()=>{
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(owner.killError,null);assert.deepEqual(report.errors,[]);
  assert.equal(read('probe/raster.wgsl').toString(),createRigidPrimaryWGSL({planetMaterial:true,rayPlaneDepth:true}));
  assert.ok(read('probe/rays.bin').equals(Buffer.from(f.input.buffer)));
  const frame=await rasterFrame(f);assert.ok(read('probe/frame.bin').equals(Buffer.from(frame.buffer)));
  for(const name of ['positions','normals','uvs','indices'])assert.ok(read('probe/'+name+'.bin').equals(Buffer.from(f.tile.mesh[name].buffer)));
});
test('raw actual and shifted depths preserve the 2mm placement gate and displaced-edge coverage',()=>{
  for(const shift of [0,1])assert.deepEqual(checkViewLodRaster(f,read(`probe/shift-${shift}.bin`),shift),report.records[shift]);
  assert.equal(report.records[0].maxError,.000244140625);assert.equal(report.records[0].hits,130);assert.equal(report.records[0].misses,57);
  assert.equal(report.records[1].addedCoverage,2);assert.ok(report.records[1].minError>1.9);assert.equal(report.ordinaryAccepted,false);
  assert.equal(checkViewLodRaster(f,read('probe/shift-0.bin'),1).gatePassed,false);
});
test('full normal/coverage visualization derives from raw GPU texels; corrupt coverage fails',()=>{
  const bytes=read('probe/shift-0.bin'),{width,height}=f.metadata.view,stride=Math.ceil(width*16/256)*256;
  const png=PNG.sync.read(read('probe/normal-coverage.png'));assert.equal(png.width,width);assert.equal(png.height,height);
  let count=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const p=y*stride+x*16,q=(y*width+x)*4,t=bytes.readFloatLE(p+12);assert.ok(Number.isFinite(t));
    if(t>0){count++;const normal=[0,1,2].map(k=>bytes.readFloatLE(p+k*4));assert.ok(Math.abs(Math.hypot(...normal)-1)<.0001);
      for(let k=0;k<3;k++)assert.equal(png.data[q+k],Math.round((normal[k]*.5+.5)*220+20));}
    else assert.deepEqual(Array.from(png.data.subarray(q,q+3)),[15,21,28]);
  }
  assert.equal(count,113471);assert.equal(count,json('probe/post-run-analysis.json').visiblePixels);
  const first=f.metadata.references.find(r=>r.t>0),at=Math.floor(first.py)*stride+Math.floor(first.px)*16+12;
  for(const value of [-1,NaN]){const bad=Buffer.from(bytes);bad.writeFloatLE(value,at);assert.throws(()=>checkViewLodRaster(f,bad,0));}
});
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('actual raster module compiles in native Naga',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:read('probe/raster.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);
});
