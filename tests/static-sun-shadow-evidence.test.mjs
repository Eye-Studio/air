import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
const root=new URL('../docs/evidence/static-sun-shadow-20261109/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
const report=json('report.json'),N=128*128;
const floats=name=>{const b=read(name);return new Float32Array(b.buffer,b.byteOffset,b.byteLength/4);};

test('actual tree-shadow receipt authenticates original sources and every raw GPU artifact',()=>{
 for(const [name,pin] of Object.entries(report.pins)){
  const bytes=read(name);assert.equal(bytes.length,pin.bytes,name);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
 }
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
 assert.deepEqual(json('errors.json'),{errors:[],failure:null,cleanup:[]});
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.nativeAccepted,false);assert.equal(report.performanceAccepted,false);
 assert.match(read('source-rhi__static-sun-shadow-pass.mjs').toString(),/depthBiasSlopeScale: 1/);
});
test('ground-only omission clears every receiver; real geometry shadows are nonempty, disabled map is identity',()=>{
 const full=floats('full.bin'),omitted=floats('omitted.bin'),disabled=floats('disabled.bin');
 assert.equal(full.length,N);assert.equal(omitted.length,N);assert.equal(disabled.length,N);
 for(let i=0;i<N;i++){
  assert.ok(Number.isFinite(full[i])&&full[i]>=0&&full[i]<=1.00001);
  // Four F32 bilinear weights can sum one ULP either side of identity.
  assert.ok(Number.isFinite(omitted[i])&&Math.abs(omitted[i]-1)<=2e-7);assert.equal(disabled[i],1);
 }
 assert.equal(full.filter(v=>v<.1).length,report.blocked);assert.equal(full.filter(v=>v>.99).length,report.lit);
 assert.ok(report.blocked>100&&report.lit>100);assert.equal(report.omittedLit,N);
});
test('CPU triangle rays independently verify the saved ground witnesses',()=>{
 const vb=gunzipSync(read('mesh-positions.bin.gz')),ib=gunzipSync(read('mesh-indices.bin.gz'));
 const p=new Float32Array(vb.buffer,vb.byteOffset,vb.byteLength/4),ix=new Uint32Array(ib.buffer,ib.byteOffset,ib.byteLength/4);
 const fixture=json('fixture.json'),sun=fixture.localSun,positions=floats('positions.bin'),values=floats('full.bin');
 assert.equal(ix.length,fixture.triangles*3);
 const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],sub=(a,b)=>a.map((v,k)=>v-b[k]);
 let clear=0,dark=0,mismatches=0;
 const witnesses=json('cpu-witnesses.json');assert.equal(witnesses.length,66);
 for(const w of witnesses){
  assert.deepEqual(w.origin,Array.from(positions.subarray(w.i*4,w.i*4+3)));assert.equal(w.visibility,values[w.i]);
  let blocked=false;
  for(let i=0;i<ix.length;i+=3){
   const a=Array.from(p.subarray(ix[i]*3,ix[i]*3+3)),b=Array.from(p.subarray(ix[i+1]*3,ix[i+1]*3+3)),c=Array.from(p.subarray(ix[i+2]*3,ix[i+2]*3+3));
   const e1=sub(b,a),e2=sub(c,a),h=cross(sun,e2),det=dot(e1,h);if(Math.abs(det)<1e-10)continue;
   const s=sub(w.origin,a),u=dot(s,h)/det;if(u<0||u>1)continue;
   const q=cross(s,e1),v=dot(sun,q)/det;if(v<0||u+v>1)continue;
   if(dot(e2,q)/det>.1){blocked=true;break;}
  }
  assert.equal(blocked,w.occluded);
  if(!blocked&&w.visibility>.99)clear++;if(blocked&&w.visibility<.1)dark++;
  if(blocked?w.visibility>.9:w.visibility<.1)mismatches++;
 }
 assert.equal(clear,report.clear);assert.equal(dark,report.dark);assert.equal(mismatches,0);assert.equal(mismatches,report.mismatches);
});
test('real surface/fog consumers change solar energy only, with a separate fog-only witness',()=>{
 assert.deepEqual(read('night-shadowed-before.bin'),read('night-unshadowed-before.bin'));
 assert.deepEqual(read('night-shadowed-after.bin'),read('night-unshadowed-after.bin'));
 assert.deepEqual(read('fog-only-before.bin'),read('unshadowed-before.bin'));
 const names=['shadowed-before','unshadowed-before','shadowed-after','unshadowed-after','fog-only-after'],buffers=names.map(n=>read(n+'.bin'));
 let surface=0,fog=0,max=0;
 for(let i=0;i<N;i++)for(let c=0;c<3;c++){
  const v=buffers.map(b=>decodeHalf(b.readUInt16LE(i*8+c*2)));assert.ok(v.every(x=>Number.isFinite(x)&&x>=0));
  assert.ok(v[0]<=v[1]+.00001&&v[2]<=v[3]+.00001&&v[4]<=v[3]+.00001);
  if(v[1]-v[0]>.001)surface++;if(v[3]-v[4]>0)fog++;max=Math.max(max,v[3]-v[4]);
 }
 assert.equal(surface,report.surfaceChanges);assert.equal(fog,report.fogChanges);assert.equal(max,report.maxFogChange);
 assert.ok(surface>100&&fog>100&&max>=2**-14);
 for(let i=0;i<8;i++){const raw=read('map-timestamps-'+i+'.bin'),ms=Number(raw.readBigUInt64LE(8)-raw.readBigUInt64LE(0))/1e6;assert.ok(ms>0);assert.equal(ms,report.mapGpuMs[i]);}
 assert.equal(report.mapGpuMedianMs,report.mapGpuMs.slice(2).sort((a,b)=>a-b)[3]);
});
