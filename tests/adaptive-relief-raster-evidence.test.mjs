import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildAdaptiveReliefQueryFixture} from '../tools/helpers/adaptive-relief-query-fixture.mjs';
import {createGeographicRasterCamera} from '../tools/helpers/geographic-raster-camera.mjs';
import {bruteStaticMesh} from '../tools/static-mesh-query-gpu.mjs';
import {interpolateProjectedMesh} from '../tools/geographic-raster-residual.mjs';

const zip=readFileSync(new URL('../docs/evidence/adaptive-relief-raster-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'89128b6395631d66f90dd5d5fd31ffd9232f5b4a30d2c068acc759df01a2656e');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const fixture=buildAdaptiveReliefQueryFixture(),camera=await createGeographicRasterCamera(fixture.metadata.frame);
const {size,rays}=camera,report=json('probe/report.json');
const expected=Array.from({length:size*size},(_,i)=>bruteStaticMesh(fixture.packet,rays.subarray(i*8,i*8+8)));
test('adaptive raster evidence retains exact inputs and a terminal rejected owner',()=>{
  const owner=json('owner.json');assert.equal(owner.code,1);assert.equal(owner.passed,false);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  for(const[name,array]of Object.entries({packet:fixture.packet.data,rays,uniforms:camera.uniforms,
    positions:fixture.renderMeshes[0].positions,indices:fixture.renderMeshes[0].indices}))
    assert.ok(read('probe/'+name+'.bin').equals(Buffer.from(array.buffer,array.byteOffset,array.byteLength)));
  assert.equal(report.geometry,'adaptive');assert.equal(report.ownerMode,'paired');
  assert.equal(report.accepted,false);assert.equal(report.domain.scalarReplacementCertified,false);
});
function verify(overrides={}){
  const query=overrides.query??read('probe/gpu-query.bin');assert.equal(query.length,(size*size+3)*64);
  let maxQuery=0;
  for(let i=0;i<expected.length;i++){
    assert.ok(expected[i].t>0);assert.equal(query.readFloatLE(i*64+44),1);
    assert.equal(query.readUInt32LE(i*64+60),1);
    const error=Math.abs(query.readFloatLE(i*64)-expected[i].t);assert.ok(error<.0002);maxQuery=Math.max(maxQuery,error);
  }
  for(let i=size*size*64;i<query.length;i+=4)assert.equal(query.readUInt32LE(i),0xdeadbeef);
  assert.equal(maxQuery,report.gpuQuery.maxGpuQueryOracleError);
  const stride=Math.ceil(size*16/256)*256;
  for(const shift of [0,1]){
    const bytes=overrides[shift]??read(`probe/shift-${shift}-hit.bin`);assert.equal(bytes.length,stride*size);
    let min=Infinity,max=0,maxQueryDifference=0;
    for(let i=0;i<expected.length;i++){
      const distance=bytes.readFloatLE(Math.floor(i/size)*stride+i%size*16+12);
      assert.ok(Number.isFinite(distance)&&distance>0);
      const error=Math.abs(distance-expected[i].t);min=Math.min(min,error);max=Math.max(max,error);
      maxQueryDifference=Math.max(maxQueryDifference,Math.abs(distance-query.readFloatLE(i*64)));
    }
    const record=report.records[shift];assert.equal(min,record.minErrorMeters);assert.equal(max,record.maxErrorMeters);
    assert.equal(maxQueryDifference,record.maxRasterGpuQueryError);
    assert.equal(record.gatePassed,shift?min>.5:max<.002);
  }
}
test('raw raster distances independently reproduce rejection and shifted control',()=>{verify();});
test('missing pixels, nonfinite data and query tail corruption cannot pass replay',()=>{
  const missing=Buffer.from(read('probe/shift-0-hit.bin'));missing.writeFloatLE(-1,12);assert.throws(()=>verify({0:missing}));
  const nan=Buffer.from(read('probe/shift-0-hit.bin'));nan.writeFloatLE(NaN,12);assert.throws(()=>verify({0:nan}));
  const query=Buffer.from(read('probe/gpu-query.bin'));query.writeUInt32LE(0,query.length-4);assert.throws(()=>verify({query}));
});
test('retained adaptive raster residual tracks subpixel setup rather than a metre placement shift',()=>{
  const bytes=read('probe/shift-0-hit.bin'),stride=Math.ceil(size*16/256)*256;
  const results=[0,256].map(subpixel=>{
    const distances=interpolateProjectedMesh(fixture.renderMeshes[0],camera,subpixel);
    let max=0,squared=0,maxVsRay=0;
    for(let i=0;i<distances.length;i++){
      assert.ok(Number.isFinite(distances[i]));
      const actual=bytes.readFloatLE(Math.floor(i/size)*stride+i%size*16+12);
      const error=Math.abs(actual-distances[i]);max=Math.max(max,error);squared+=error*error;
      maxVsRay=Math.max(maxVsRay,Math.abs(expected[i].t-distances[i]));
    }
    return {max,rms:Math.sqrt(squared/distances.length),maxVsRay};
  });
  assert.ok(results[0].maxVsRay<.00002);
  assert.ok(results[0].max>.0029&&results[0].max<.0031);
  assert.ok(results[1].max<.0005);
  assert.ok(results[1].rms<results[0].rms/20);
  // Diagnostic agreement does not waive the original numerical admission gate.
  assert.equal(report.accepted,false);
});
