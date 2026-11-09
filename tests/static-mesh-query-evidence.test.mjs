import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createStaticMeshQueryWGSL} from '../shaders/webgpu/static-mesh-query.mjs';
import {validateStaticMeshQueryPacket} from '../engine/render/static-mesh-query-packet.mjs';
import {bruteStaticMesh} from '../tools/static-mesh-query-gpu.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {getTriangleIntersectionWGSL} from '../shaders/webgpu/shared-triangle.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/static-mesh-query-20261110/gpu.zip',import.meta.url));
assert.equal(sha(zip),'b08efcba65987e1d6ad84baca0ff9489332bd564798c086889d3ae8bb73124fd');
const files=unzipSync(zip),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);},json=name=>JSON.parse(read(name));
const floats=name=>{const b=read(name);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));};

test('static-query archive authenticates all source, geometry, rays and actual outputs',async()=>{
 const index=json('index.json');assert.deepEqual(Object.keys(files).sort(),[...Object.keys(index.pins),'index.json'].sort());
 for(const [name,pin]of Object.entries(index.pins)){const bytes=read(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);}
 const h=await loadRayTransport('glass');assert.equal(read('executed.wgsl').toString(),createStaticMeshQueryWGSL(getTriangleIntersectionWGSL(h.ray.createRayCharacterWGSL())));
 assert.deepEqual(json('errors.json'),[]);const report=json('report.json');assert.equal(report.executionPassed,true);
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);assert.match(report.scope,/Not integrated Direct/);
});

test('raw forest/fixture queries match an independent no-BVH oracle, including explicit unresolved status',()=>{
 const report=json('report.json');
 for(const cohort of ['simple','forest']){
  const fixture=json(cohort+'-fixture.json'),packet={...fixture,data:floats(cohort+'-geometry.bin'),normals:floats(cohort+'-normals.bin')};
  validateStaticMeshQueryPacket(packet);if(cohort==='forest')assert.equal(packet.triCount,108432);
  const rays=floats(cohort+'-rays.bin'),count=rays.length/8,reference=[];
  for(let i=0;i<count;i++)reference.push(bruteStaticMesh(packet,rays.subarray(i*8,i*8+8)));
  for(const mode of ['nearest','any','budget']){
   const bytes=read(cohort+'-'+mode+'.bin');let hits=0,misses=0,invalid=0,exhausted=0,maxNodes=0,maxTriangles=0,maxDistanceError=0,offscreen=0;
   for(let i=0;i<count;i++){
    const p=i*64,status=bytes.readFloatLE(p+44),tri=bytes.readFloatLE(p+12),t=bytes.readFloatLE(p),expected=reference[i];
    assert.equal(bytes.readUInt32LE(p+60),1);maxNodes=Math.max(maxNodes,bytes.readUInt32LE(p+48));maxTriangles=Math.max(maxTriangles,bytes.readUInt32LE(p+52));
    if(expected===null){assert.equal(status,2);invalid++;continue;}
    if(mode==='budget'){assert.ok(status===0||status===3);if(status===3)exhausted++;else misses++;continue;}
    assert.equal(status,expected.triangle>=0?1:0);if(status===0){assert.equal(t,-1);assert.equal(tri,-1);misses++;continue;}
    assert.ok(Number.isInteger(tri)&&tri>=0&&tri<packet.triCount);hits++;
    if(mode==='nearest'){const error=Math.abs(t-expected.t);assert.ok(error<.001);maxDistanceError=Math.max(maxDistanceError,error);}
    const base=packet.triangleOffset+tri*16,u=bytes.readFloatLE(p+4),v=bytes.readFloatLE(p+8),w=1-u-v,ray=rays.subarray(i*8,i*8+8);
    assert.ok(t>ray[3]&&t<ray[7]);assert.equal(bytes.readFloatLE(p+28),packet.data[base+15]);if(bytes.readFloatLE(p+28)===23)offscreen++;
    for(let k=0;k<3;k++)assert.ok(Math.abs(packet.data[base+k]*w+packet.data[base+3+k]*u+packet.data[base+6+k]*v-ray[k]-ray[k+4]*t)<.001);
    for(let k=0;k<2;k++)assert.ok(Math.abs(packet.data[base+9+k]*w+packet.data[base+11+k]*u+packet.data[base+13+k]*v-bytes.readFloatLE(p+32+k*4))<.0005);
   }
   for(let i=count*64;i<bytes.length;i+=4)assert.equal(bytes.readUInt32LE(i),0xdeadbeef);
   const record=report.records.find(r=>r.cohort===cohort&&r.mode===mode);
   assert.deepEqual({count,hits,misses,invalid,exhausted,maxNodes,maxTriangles,maxDistanceError,offscreen},
    Object.fromEntries(['count','hits','misses','invalid','exhausted','maxNodes','maxTriangles','maxDistanceError','offscreen'].map(k=>[k,record[k]])));
   if(mode==='budget')assert.ok(exhausted>0);else{assert.equal(exhausted,0);if(cohort==='simple')assert.ok(offscreen>0);}
  }
 }
});

const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('exact executed shared query WGSL validates in native Naga; not native GPU integration',{skip:!existsSync(validator)},()=>{
 const result=spawnSync(validator,[],{input:read('executed.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
 assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
});
