import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createConformingPrimaryDepthCapture} from '../tools/helpers/conforming-primary-depth-capture.mjs';

function fixture(){
  const result={unchanged:true},calls=[];
  const api=Object.freeze({getLayout(){return {hit0:{bytesPerRow:256},hit1:{bytesPerRow:256},hit2:{bytesPerRow:256}};},
    analyze(input){assert.equal(this,api);calls.push(input);return result;}});
  const host={EnginePrimaryHitStats:api},capture=createConformingPrimaryDepthCapture({width:2,height:1});
  const input={width:2,height:1,hit0:new ArrayBuffer(256),hit1:new Uint8Array(256),hit2:new DataView(new ArrayBuffer(256))};
  capture.install(host);return {host,capture,input,api,result,calls};
}

test('unarmed pass-through and ordered pair preserve analyzer results and synchronously own bytes',()=>{
  const f=fixture();assert.equal(f.host.EnginePrimaryHitStats.analyze(f.input),f.result);
  assert.throws(()=>f.capture.take('canonical'),/missing/);
  f.capture.arm('canonical');new Uint8Array(f.input.hit0)[0]=71;
  assert.equal(f.host.EnginePrimaryHitStats.analyze(f.input),f.result);
  new Uint8Array(f.input.hit0)[0]=99;
  assert.equal(f.capture.take('canonical').hit0[0],71);
  assert.equal(f.calls[1],f.input);
  assert.throws(()=>f.capture.arm('canonical'),/ordered/);
  f.capture.arm('candidate');f.host.EnginePrimaryHitStats.analyze(f.input);
  assert.equal(f.capture.take('candidate').hit0[0],99);
  assert.throws(()=>f.capture.arm('candidate'),/Duplicate/);
  f.capture.close();f.capture.close();assert.equal(f.host.EnginePrimaryHitStats,f.api);
});

test('foreign realm mapped buffers and exact subviews are copied before detachment',()=>{
  const f=fixture();f.input.hit0=vm.runInNewContext('new ArrayBuffer(256)');
  const larger=new Uint8Array(512);larger[128]=42;f.input.hit1=larger.subarray(128,384);
  f.capture.arm('canonical');f.host.EnginePrimaryHitStats.analyze(f.input);
  structuredClone(f.input.hit0,{transfer:[f.input.hit0]});larger.fill(0);
  assert.equal(f.capture.take('canonical').hit0.length,256);
  assert.equal(f.capture.take('canonical').hit1[0],42);f.capture.close();
});

test('wrong extents, short buffers and shared bytes fail closed without retained mapped aliases',()=>{
  for(const mutate of [i=>i.width=3,i=>i.hit2=new Uint8Array(255),i=>i.hit0=new SharedArrayBuffer(256),i=>delete i.hit1]){
    const f=fixture();mutate(f.input);f.capture.arm('canonical');
    assert.throws(()=>f.host.EnginePrimaryHitStats.analyze(f.input));
    assert.throws(()=>f.capture.take('canonical'),/healthy/);
    assert.throws(()=>f.capture.arm('candidate'),/healthy/);f.capture.close();
  }
});

test('installation, ownership and active-request lifecycle are explicit',()=>{
  assert.throws(()=>createConformingPrimaryDepthCapture({width:0}));
  const f=fixture();assert.throws(()=>f.capture.install(f.host),/Single/);
  f.capture.arm('canonical');assert.throws(()=>f.capture.close(),/armed/);
  f.host.EnginePrimaryHitStats.analyze(f.input);
  const replacement=f.host.EnginePrimaryHitStats;f.host.EnginePrimaryHitStats={};
  assert.throws(()=>f.capture.close(),/ownership/);f.host.EnginePrimaryHitStats=replacement;f.capture.close();
  assert.throws(()=>f.capture.arm('candidate'));
});

test('settled readback rejection can abort an armed capture and restore without hiding the original error',()=>{
  const f=fixture(),error=new Error('GPU map rejected');f.capture.arm('canonical');
  f.capture.abort(error);assert.throws(()=>f.capture.take('canonical'),/healthy/);
  assert.throws(()=>f.capture.arm('candidate'),/healthy/);
  f.capture.close();assert.equal(f.host.EnginePrimaryHitStats,f.api);
  assert.throws(()=>f.capture.abort(error),/Open/);
});
