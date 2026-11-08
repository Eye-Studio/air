import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start=app.indexOf('  if (!opticalActive && showCharacterLayer && characterLayer && !enableStereo && !graphicsCompare.state.enabled && !webgpuFrameGen');
const end=app.indexOf('  // ==== ',start);
assert.ok(start>0&&end>start);
const guard=app.slice(start,end);

function run({busy=true,stereo=false,compare=false,frameGen=false,missing=false,actor=true}={}) {
  let probes=0,notes=0,elapsed;
  const context={opticalActive:false,showCharacterLayer:actor,characterLayer:actor?{}:null,enableStereo:stereo,graphicsCompare:{state:{enabled:compare}},webgpuFrameGen:frameGen,
    rhi:missing?{}:{canStageCharacterFrame(){probes++;return !busy;}},
    performance:{now:()=>37},document:{},cpuT0:3,
    framePerf:{noteUploadBusy(now,doc,ms){assert.equal(now,37);notes++;elapsed=ms;}},history:0};
  const result=vm.runInNewContext(`(function(){${guard}history++;return 'submitted';})()`,context);
  return {result,probes,notes,elapsed,history:context.history};
}

test('busy upload admission returns before any packet/history work without a queue wait',()=>{
  assert.deepEqual(run(),{result:undefined,probes:1,notes:1,elapsed:34,history:0});
  assert.equal(run({busy:false}).history,1);
  assert.ok(app.lastIndexOf('renderClockHud(',start)<start);
  assert.ok(app.lastIndexOf('characterLayer.update(',start)<start);
  assert.ok(app.lastIndexOf('framePacket.audio.listener =',start)<start);
  assert.ok(start<app.indexOf('lastRayCamState = {',start));
  assert.ok(start<app.indexOf('rhi, framePacket',start));
  assert.doesNotMatch(guard,/await|onSubmittedWorkDone|queue\.|commit|lastPresentTimeMs\s*=/);
});

test('stereo, comparison, frame generation and older RHI adapters bypass admission',()=>{
  for(const flags of [{stereo:true},{compare:true},{frameGen:true},{missing:true},{actor:false}]) {
    const value=run(flags);assert.equal(value.history,1);assert.equal(value.notes,0);
  }
});

test('admission URL requires diagnostics and staging opt-in together',()=>{
  const expression=app.match(/characterUploadAdmission:([\s\S]*?),\r?\n\s*glassSkyStage:/)[1];
  const run=search=>vm.runInNewContext(expression,{URLSearchParams,location:{search}});
  assert.equal(run('?characterUploadAdmission=1'),false);
  assert.equal(run('?framePerf=1&characterUploadAdmission=1'),false);
  assert.equal(run('?framePerf=1&characterMappedUploads=1&characterUploadAdmission=1'),true);
  assert.equal(run('?framePerf=1&characterMappedUploads=1&characterUploadAdmission=0'),false);
});

test('deferred ticks have their own measured CPU ring and never advance presentation counts',()=>{
  const window={};vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),{window});
  const perf=window.EngineFramePerf.createFramePerfSession({capacity:8});
  for(let i=0;i<20;i++)perf.noteUploadBusy(i+1,null,i);
  const stats=perf.snapshot();assert.equal(stats.uploadBusyCount,20);
  assert.equal(stats.cpuUploadDeferred.count,8);assert.equal(stats.cpuUploadDeferred.median,15.5);
  assert.equal(stats.cpuFrameCount,0);assert.equal(stats.sceneFrameCount,0);
  assert.match(perf.formatPanel(stats),/uploadBusy=20/);
  assert.match(perf.formatPanel(stats),/CPU upload-deferred tick ms/);
  perf.resetPresentationSamples();const reset=perf.snapshot();
  assert.equal(reset.uploadBusyCount,0);assert.equal(reset.cpuUploadDeferred.count,0);
  assert.equal(reset.rafCount,0);assert.equal(reset.gpuFrame.count,0);
});

test('live A/B changes only admission policy and validates capabilities before mutation',()=>{
  const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const start=source.indexOf('      canStageCharacterFrame() {'),end=source.indexOf('      beginFrame(nextFrame)',start);
  let probes=0;const context={uploadAdmissionEnabled:true,characterMappedUploads:true,
    characterPass:{canStageFrame(){probes++;return false;}}};
  vm.runInNewContext(`this.rhi=({${source.slice(start,end)}})`,context);
  assert.equal(context.rhi.canStageCharacterFrame(),false);
  context.rhi.setCharacterUploadAdmissionEnabled(false);
  assert.equal(context.rhi.canStageCharacterFrame(),true);assert.equal(probes,1);
  assert.equal(context.rhi.characterUploadAdmissionEnabled,false);
  assert.throws(()=>context.rhi.setCharacterUploadAdmissionEnabled('true'),/boolean/);
  context.characterMappedUploads=false;
  assert.throws(()=>context.rhi.setCharacterUploadAdmissionEnabled(true),/mapped uploads/);
  assert.equal(context.rhi.characterUploadAdmissionEnabled,false);
});
