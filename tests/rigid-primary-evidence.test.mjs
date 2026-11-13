import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createRigidPrimaryWGSL,createRigidPrimaryHitDecodeWGSL} from '../shaders/webgpu/rigid-primary.mjs';
import {decodeRasterPrimaryPixel} from '../engine/render/raster-primary-material.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/rigid-primary-mrt-20261109/gpu.zip',import.meta.url));
assert.equal(sha(zip),'c930ac74d4dee97e5b21fe2e12aa5729196aa9d43a4c6426e70fa93d18c82b26');
const files=unzipSync(zip),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
const json=name=>JSON.parse(read(name));

test('primary MRT evidence authenticates all raw sources/outputs and does not claim game integration',()=>{
 const index=json('index.json');assert.deepEqual(Object.keys(files).sort(),[...Object.keys(index.pins),'index.json'].sort());
 for(const [name,pin]of Object.entries(index.pins)){
  const bytes=read(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 assert.equal(read('material.wgsl').toString(),createRigidPrimaryWGSL());
 // Historical decoder predates explicit planet129; current decoder is freshly GPU-executed.
 const typed=unzipSync(readFileSync(new URL('../docs/evidence/planet-primary-material-20261113/gpu.zip',import.meta.url)));
 assert.ok(Buffer.from(typed['static/decode.wgsl']).toString().includes(createRigidPrimaryHitDecodeWGSL()));
 for(const name of Object.keys(files).filter(n=>n.endsWith('.bin')))
  assert.deepEqual(Buffer.from(typed['static/'+name]),read(name),name);
 assert.deepEqual(json('errors.json'),[]);const report=json('report.json');
 assert.equal(report.executionPassed,true);assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 assert.match(report.scope,/Not production transport/);assert.equal(report.records.length,5);
});

test('all actual MRT pixels reconstruct unlit material/metric depth and preserve occluded/sibling-view data',()=>{
 const f=json('fixture.json'),{W,H,viewport:v}=f;
 for(const c of f.controls){
  const output=read(c.name+'-decoded.bin'),h0=read(c.name+'-hit0.bin'),h1=read(c.name+'-hit1.bin'),h2=read(c.name+'-hit2.bin');
  const half=(bytes,i,k)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getFloat16(i*8+k*2,true);
  let surfaces=0,maxError=0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=y*W+x,p=i*48,inside=x>=v.x&&x<v.x+v.width&&y>=v.y&&y<v.y+v.height&&!(c.occlusion&&x>=44&&x<54);
   if(!inside){
    for(let k=0;k<12;k++)assert.equal(output.readFloatLE(p+k*4),-1);
    assert.equal(h0.readFloatLE(i*16+12),-1);
    assert.deepEqual([0,1,2,3].map(k=>h1.readUInt16LE(i*8+k*2)),[0x3000,0x3400,0x3800,0x3a00]);
    assert.deepEqual([0,1,2,3].map(k=>h2.readUInt16LE(i*8+k*2)),[0,0,0,0xbc00]);continue;
   }
   const normal=[0,1,2].map(k=>h0.readFloatLE(i*16+k*4)),t=h0.readFloatLE(i*16+12);
   const color=[0,1,2].map(k=>half(h1,i,k)),reflectivity=half(h1,i,3),roughness=half(h2,i,0),emission=half(h2,i,1);
   const hit=decodeRasterPrimaryPixel([...normal,t],[...color,reflectivity],[roughness,emission,half(h2,i,2),half(h2,i,3)]);
   assert.deepEqual(Array.from({length:12},(_,k)=>output.readFloatLE(p+k*4)),[...hit.color,reflectivity,...hit.normal,t,roughness,emission,-1,1]);
   const z=c.name==='far'?4:2,scale=Math.tan(f.fov*Math.PI/360);
   const dx=(x-v.x+.5-.5*v.width)/v.height*scale,dy=-(y-v.y+.5-.5*v.height)/v.height*scale;
   maxError=Math.max(maxError,Math.abs(t-z*Math.hypot(dx,dy,1)));assert.ok(maxError<.00005);surfaces++;
  }
  const record=json('report.json').records.find(r=>r.name===c.name);
  assert.equal(record.surfaces,surfaces);assert.equal(record.maxDistanceError,maxError);
 }
 for(const suffix of ['decoded','hit0','hit1','hit2']){
  assert.deepEqual(read('near-'+suffix+'.bin'),read('reverse-'+suffix+'.bin'));
  assert.deepEqual(read('near-'+suffix+'.bin'),read('lights-do-not-shade-'+suffix+'.bin'));
 }
});
