import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeFrustumDepthResidual,loadArchivedFrustumDepth} from '../tools/analyze-frustum-depth-residual.mjs';
test('CPU attribution retains raw depth discrepancy and distinguishes normal displacement from acceptance',()=>{
  const report=analyzeFrustumDepthResidual();
  assert.deepEqual(report,JSON.parse(readFileSync(new URL('../docs/evidence/frustum-depth-residual-20261116.json',import.meta.url))));
  assert.equal(report.changed,113473);assert.equal(report.worst[0].depthDifference,1.07379150390625);
  assert.ok(report.worst[0].scalarF64.field>.048&&report.worst[0].meshF64.field<0);
  assert.equal(report.ordinaryAccepted,false);assert.match(report.scope,/NOT GPU/);
});
test('actual GPU fields at every archived changed pixel stay within existing5cm surface band',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/frustum-depth-residual-gpu-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes),'3d2b49293671de8dd51601e59d94b17cfa88ec94cf60e56af9ec523ded6663e6');
  const files=unzipSync(bytes),root='frustum-depth-residual-gpu-20261116/';
  const b=n=>Buffer.from(files[root+n]),json=n=>JSON.parse(b(n));
  const owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(report.passed,true);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);assert.equal(report.ordinaryAccepted,false);
  for(const[name,pin]of Object.entries(report.pins)){
    const data=b('probe/'+name);assert.equal(data.length,pin.bytes);assert.equal(sha(data),pin.sha256);
  }
  const f=loadArchivedFrustumDepth(),input=b('probe/input.bin'),output=b('probe/output.bin');
  assert.ok(b('probe/uniforms.bin').equals(Buffer.from(f.u.buffer)));
  assert.ok(b('probe/field.bin').equals(Buffer.from(f.field.buffer)));
  assert.equal(input.length,113473*16);assert.equal(output.length,input.length);
  const stride=Math.ceil(f.u[0]*16/256)*256;
  let amax=0,bmax=0,changed=0;const pixels=new Set();
  for(let at=0;at<input.length;at+=16){
    const x=input.readFloatLE(at),y=input.readFloatLE(at+4),pixel=y*stride+x*16;
    assert.ok(Number.isInteger(x)&&x>=0&&x<f.u[0]&&Number.isInteger(y)&&y>=0&&y<f.u[1]);
    pixels.add(y*f.u[0]+x);assert.ok(!f.a.subarray(pixel,pixel+16).equals(f.b.subarray(pixel,pixel+16)));
    assert.equal(input.readUInt32LE(at+8),f.a.readUInt32LE(pixel+12));
    assert.equal(input.readUInt32LE(at+12),f.b.readUInt32LE(pixel+12));
    const a=output.readFloatLE(at),b=output.readFloatLE(at+4);assert.ok(Number.isFinite(a)&&Number.isFinite(b));
    amax=Math.max(amax,Math.abs(a));bmax=Math.max(bmax,Math.abs(b));assert.equal(output.readFloatLE(at+12),1);
    if(output.readUInt32LE(at+4)!==output.readUInt32LE(at+8))changed++;
  }
  assert.equal(amax,.04998779296875);assert.equal(bmax,.04632568359375);
  assert.equal(report.stats.scalarMaxAbs,amax);assert.equal(report.stats.meshMaxAbs,bmax);
  assert.equal(report.stats.scalarAbove5cm,0);assert.equal(report.stats.meshAbove5cm,0);
  assert.equal(changed,113473);assert.equal(report.stats.shiftedControlChanged,changed);
  let expectedPixels=0;
  for(let y=0;y<f.u[1];y++)for(let x=0;x<f.u[0];x++){
    const at=y*stride+x*16;if(!f.a.subarray(at,at+16).equals(f.b.subarray(at,at+16)))expectedPixels++;
  }
  assert.equal(pixels.size,expectedPixels);assert.equal(report.count,expectedPixels);
});
