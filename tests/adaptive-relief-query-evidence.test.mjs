import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildAdaptiveReliefQueryFixture} from '../tools/helpers/adaptive-relief-query-fixture.mjs';
import {bruteStaticMesh} from '../tools/static-mesh-query-gpu.mjs';
import {createStaticMeshQueryWGSL} from '../shaders/webgpu/static-mesh-query.mjs';
import {RAY_ALIGNED_TRIANGLE_CANDIDATE} from '../tools/helpers/ray-aligned-triangle-candidate.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/adaptive-relief-query-20261115.zip',import.meta.url));
assert.equal(sha(zip),'6a7cf9c3440a1eac0e4052b54f8690253f0928f6e3931c858c3e46b0ae604974');
const files=unzipSync(zip),read=name=>Buffer.from(files[name]),json=name=>JSON.parse(read('probe/'+name));
const fixture=buildAdaptiveReliefQueryFixture(),rays=Float32Array.from(fixture.rays.flat());
const reference=fixture.rays.map((_,i)=>bruteStaticMesh(fixture.packet,rays.subarray(i*8,i*8+8)));

test('actual adaptive GPU archive authenticates its owner, sources and exact prepared geometry',()=>{
  assert.equal(zip.length,1197180);const owner=JSON.parse(read('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  for(const [name,pin]of Object.entries(json('index.json').pins)){
    const bytes=read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  assert.deepEqual(json('errors.json'),[]);assert.equal(json('report.json').executionPassed,true);
  assert.equal(json('report.json').ordinaryAccepted,false);assert.equal(json('report.json').performanceAccepted,false);
  assert.equal(read('probe/executed.wgsl').toString(),createStaticMeshQueryWGSL(RAY_ALIGNED_TRIANGLE_CANDIDATE));
  for(const [name,array]of [['geometry',fixture.packet.data],['normals',fixture.packet.normals],['rays',rays]])
    assert.ok(read('probe/adaptive-'+name+'.bin').equals(Buffer.from(array.buffer,array.byteOffset,array.byteLength)));
  for(const name of ['positions','normals','uvs','indices']){
    const a=fixture.renderMeshes[0][name];assert.ok(read('probe/adaptive-prepared-'+name+'.bin').equals(Buffer.from(a.buffer,a.byteOffset,a.byteLength)));
  }
  assert.deepEqual(json('adaptive-metadata.json'),JSON.parse(JSON.stringify(fixture.metadata)));
});
function verify(overrides={},report=json('report.json')){
  for(const mode of ['nearest','any','budget']){
    const bytes=overrides[mode]??read('probe/adaptive-'+mode+'.bin');assert.equal(bytes.length,71*64);
    let hits=0,misses=0,invalid=0,exhausted=0,maxNodes=0,maxTriangles=0,maxDistanceError=0;
    for(let i=0;i<68;i++){
      const p=i*64,status=bytes.readFloatLE(p+44),t=bytes.readFloatLE(p),tri=bytes.readFloatLE(p+12),expected=reference[i];
      assert.equal(bytes.readUInt32LE(p+60),1);maxNodes=Math.max(maxNodes,bytes.readUInt32LE(p+48));maxTriangles=Math.max(maxTriangles,bytes.readUInt32LE(p+52));
      if(expected===null){assert.equal(status,2);invalid++;continue;}
      if(mode==='budget'){assert.ok(status===0||status===3);if(status===3)exhausted++;else misses++;continue;}
      assert.equal(status,expected.triangle>=0?1:0);
      if(status===0){assert.equal(t,-1);assert.equal(tri,-1);misses++;continue;}hits++;
      assert.ok(Number.isInteger(tri)&&tri>=0&&tri<fixture.packet.triCount);
      if(mode==='nearest'){const error=Math.abs(t-expected.t);assert.ok(error<.001);maxDistanceError=Math.max(maxDistanceError,error);}
      const base=fixture.packet.triangleOffset+tri*16,u=bytes.readFloatLE(p+4),v=bytes.readFloatLE(p+8),w=1-u-v;
      assert.ok(u>=-1e-5&&v>=-1e-5&&w>=-1e-5);
      assert.ok(t>rays[i*8+3]&&t<rays[i*8+7]);
      for(let k=0;k<3;k++){
        const position=fixture.packet.data[base+k]*w+fixture.packet.data[base+3+k]*u+fixture.packet.data[base+6+k]*v;
        assert.ok(Math.abs(position-rays[i*8+k]-rays[i*8+4+k]*t)<.001);
      }
      assert.equal(bytes.readFloatLE(p+28),fixture.packet.data[base+15]);
      const n=[0,1,2].map(k=>fixture.packet.normals[tri*12+k]*w+fixture.packet.normals[tri*12+3+k]*u+fixture.packet.normals[tri*12+6+k]*v);
      const length=Math.hypot(...n);assert.ok(length>0);
      for(let k=0;k<3;k++)assert.ok(Math.abs(bytes.readFloatLE(p+16+k*4)-n[k]/length)<.0001);
      for(let k=0;k<2;k++){
        const uv=fixture.packet.data[base+9+k]*w+fixture.packet.data[base+11+k]*u+fixture.packet.data[base+13+k]*v;
        assert.ok(Math.abs(bytes.readFloatLE(p+32+k*4)-uv)<.0005);
      }
    }
    for(let i=68*64;i<bytes.length;i+=4)assert.equal(bytes.readUInt32LE(i),0xdeadbeef);
    const actual={count:68,hits,misses,invalid,exhausted,maxNodes,maxTriangles,maxDistanceError};
    const recorded=report.records.find(r=>r.mode===mode);assert.deepEqual(actual,Object.fromEntries(Object.keys(actual).map(k=>[k,recorded[k]])));
  }
}
test('raw GPU hits, misses and exhaustion replay against independent brute force',()=>verify());
test('false clear, overwritten tail and forged result counts are rejected',()=>{
  const clear=Buffer.from(read('probe/adaptive-nearest.bin'));clear.writeFloatLE(0,44);assert.throws(()=>verify({nearest:clear}));
  const tail=Buffer.from(read('probe/adaptive-any.bin'));tail.writeUInt32LE(0,68*64);assert.throws(()=>verify({any:tail}));
  const report=json('report.json');report.records[0].hits++;assert.throws(()=>verify({},report));
});

const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('executed adaptive-query WGSL validates in native Naga, not native GPU',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:read('probe/executed.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);
});
