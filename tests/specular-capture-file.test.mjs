import test from 'node:test';
import assert from 'node:assert/strict';
import { specularCaptureBlob, decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { specularCaptureEnabled } from '../env/browser/specular-capture-qa.mjs';

function sample() { return { schemaVersion:1,kind:'single-frame-specular-capture',frame:{serial:7},
  manifest:{stages:[{code:'exact code'}]},
  inputs:[{id:'group0:0',descriptor:{kind:'buffer'},parts:[{bytes:new Uint8Array([0,255,13,10])}]}],
  output:[{id:'group1:9',descriptor:{kind:'texture',format:'rgba16float'},parts:[{mip:0,layer:0,width:1,height:1,bytes:new Uint8Array(8).fill(7)}]}] }; }

test('capture file round-trips raw bytes and source metadata without JSON expanding typed arrays', async () => {
  const value=sample(), blob=specularCaptureBlob(value);
  const actual=decodeSpecularCapture(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(actual.frame,value.frame);assert.deepEqual(actual.manifest,value.manifest);
  assert.deepEqual(actual.inputs[0].parts[0].bytes,value.inputs[0].parts[0].bytes);
  assert.deepEqual(actual.output[0].parts[0].bytes,value.output[0].parts[0].bytes);
  assert.equal(value.inputs[0].parts[0].offset,undefined,'encoder must not mutate capture');
});

test('capture file rejects bad headers, truncation, foreign schema and overlapping ranges', async () => {
  const bytes=new Uint8Array(await specularCaptureBlob(sample()).arrayBuffer());
  assert.throws(()=>decodeSpecularCapture(bytes.subarray(0,15)),/header/);
  assert.throws(()=>decodeSpecularCapture(bytes.subarray(0,bytes.length-1)),/extent/);
  const corrupt=bytes.slice();corrupt[0]=0;assert.throws(()=>decodeSpecularCapture(corrupt),/header/);
  const header=new DataView(bytes.buffer), size=header.getUint32(8,true);
  const index=JSON.parse(new TextDecoder().decode(bytes.subarray(16,16+size)));
  index.output[0].parts[0].offset=0;
  const encoded=new TextEncoder().encode(JSON.stringify(index)), rewritten=new Uint8Array(16+encoded.length+12);
  rewritten.set(bytes.subarray(0,16));new DataView(rewritten.buffer).setUint32(8,encoded.length,true);
  rewritten.set(encoded,16);rewritten.set(bytes.subarray(16+size),16+encoded.length);
  assert.throws(()=>decodeSpecularCapture(rewritten),/range/);
  assert.throws(()=>specularCaptureBlob({...sample(),schemaVersion:2}),/required/);
});

test('capture QA requires exact single flags and loopback, never production or LAN', () => {
  for(const hostname of ['localhost','127.0.0.1','[::1]']) assert.equal(specularCaptureEnabled({hostname,search:'?framePerf=1&specularCapture=1'}),true);
  for(const hostname of ['airengine.tech','192.168.2.80','localhost.evil']) assert.equal(specularCaptureEnabled({hostname,search:'?framePerf=1&specularCapture=1'}),false);
  for(const search of ['', '?framePerf=1','?specularCapture=1','?framePerf=1&specularCapture=1&specularCapture=0','?framePerf=1&framePerf=1&specularCapture=1']) {
    assert.equal(specularCaptureEnabled({hostname:'localhost',search}),false);
  }
});
