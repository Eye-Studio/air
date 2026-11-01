import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessBodyReplay} from '../tools/solar-witness-body-replay.mjs';

const evidence=new URL('../docs/evidence/solar-parent-runtime-2026-11-01/',import.meta.url);
const json=async name=>JSON.parse(await readFile(new URL(name,evidence),'utf8'));
const raw=new Uint8Array(gunzipSync(await readFile(new URL('capture-fov25.airsolar.gz',evidence))));
const current=await unpackSolarWitness(raw);
const old=await unpackSolarWitness(new Uint8Array(gunzipSync(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url)))));

test('actual parent renderer captures retain two exact HDR matches and the unwaived failing comparison',async()=>{
  for(const name of ['fov70.json','fov100.json']){
    const result=await json(name);
    assert.equal(result.metadata.variant,'parent-grazing');assert.equal(result.analysis.status,'PASS');
    assert.deepEqual([result.width,result.height,result.analysis.components],[788,559,1321476]);
    assert.equal(result.analysis.failedComponents,0);assert.equal(result.analysis.absolute.max,0);
  }
  const failed=await json('fov25.json');
  assert.equal(failed.metadata.variant,'parent-grazing');assert.equal(failed.metadata.serial,383);
  assert.equal(failed.analysis.status,'FAIL');assert.equal(failed.analysis.failedComponents,3);
  assert.deepEqual(failed.analysis,current.header.analysis);
  assert.deepEqual([failed.analysis.worstPixel.x,failed.analysis.worstPixel.y],[346,202]);
  // The summary does not enumerate ALL failing coordinates. Do not use this
  // test to certify that every failed component belongs to that one pixel.
});

test('new worst-ray witness retains exact old geometry/records and only an unused body-uniform word differs',async()=>{
  assert.equal(createHash('sha256').update(raw).digest('hex'),'1f66064d9eb7e37909f32a372e129632e7ef18af20bc547300d28c33bd25cf62');
  for(const name of ['terrain','relief','baseline-record','baseline-wgsl'])assert.deepEqual(current.sections[name],old.sections[name]);
  assert.deepEqual(current.sections['baseline-record'],current.sections['candidate-record']);
  const before=new DataView(old.sections.uniform.buffer),after=new DataView(current.sections.uniform.buffer);
  const changes=Array.from({length:124},(_,i)=>i).filter(i=>before.getUint32(i*4,true)!==after.getUint32(i*4,true));
  assert.deepEqual(changes,[115]);assert.equal(before.getFloat32(115*4,true),1);assert.equal(after.getFloat32(115*4,true),0);
  assert.equal(after.getFloat32(7*4,true),25);
  const context={window:{}};vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  for(const arm of ['baseline','candidate']){
    const replay=await buildSolarWitnessBodyReplay(current,arm),masked=selector.maskStageComments(replay.code);
    const fields=masked.match(/struct FrameUniforms\s*\{([^{}]+)\}/)[1].split(',').map(v=>v.trim()).filter(Boolean);
    assert.equal(fields[28],'prevCamForward: vec4f');
    assert.equal([...masked.matchAll(/\bprevCamForward\b/g)].length,1,'body/integral closure may only declare, never select that uniform field');
  }
  // This permits reuse of the recorded geometry reference, not a declaration
  // that Vulkan intermediate values were directly captured from the browser.
});
