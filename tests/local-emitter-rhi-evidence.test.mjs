import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {summarizeCohorts,readLocalEmitterRhiEvidence as readEvidence} from '../tools/local-emitter-rhi-evidence.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';
const order=['canonical','candidate','candidate','canonical','canonical','candidate'];
const sha=b=>createHash('sha256').update(b).digest('hex');
const cohorts=()=>order.map((role,index)=>({index,role,gpu:Array.from({length:40},()=>({gpuFrameMs:10,gpuPassTruncated:false})),
  cpu:Array.from({length:28},()=>({submitMs:1,fencedMs:2})),counters:Array.from({length:28},()=>({buffers:0,textures:0,writeTextureCalls:0}))}));

test('actual full RHI images and raw uploads stay exact but retained warm-cost gate fails',async()=>{
  const actual=loadRocketEvidence(new URL('../docs/evidence/local-emitter-demand-rhi-20261112/',import.meta.url),[]);
  assert.equal(actual.manifest.sha256,'29c6a59f0f9a5dc51b182a1d20e004574461bf7b2f65f274fa8250d7484232fd');
  const files=actual.archive.cases.rhi.files;
  const result=await readEvidence('',{read:async n=>actual.blob(files[n])});
  assert.equal(result.qualityExact,true);assert.equal(result.combinedLightWitness,true);
  assert.equal(result.initialAbsenceModules,2);assert.equal(result.accepted,false);
  assert.equal(result.firstSubmittedMs,94621.8057);
  assert.deepEqual(result.states[1].failedGates.map(g=>g.gate),['warmMaximum']);
  assert.ok(result.states[1].failedGates[0].ratio>1.13);
  assert.equal(actual.manifest.failedPreparation.owner.code,1);
  assert.equal(actual.manifest.promotion.approved,false);
});

test('fixed ABBAAB counts and nearest-rank steady/inclusive cost gates',()=>{
  const input=cohorts(),before=structuredClone(input),result=summarizeCohorts(input);
  assert.equal(result.accepted,true);assert.equal(result.canonical.calls,84);assert.equal(result.inclusiveCandidate.calls,120);
  assert.deepEqual(input,before);
  input[1].gpu[0].gpuFrameMs=20;
  const failed=summarizeCohorts(input);assert.equal(failed.accepted,false);assert.ok(failed.failedGates.some(g=>g.gate==='warmMaximum'));
  const spread=cohorts();for(const g of spread[1].gpu)g.gpuFrameMs=12;
  assert.ok(summarizeCohorts(spread).failedGates.some(g=>g.gate==='sameRoleSpread.candidate'));
});

test('malformed schedules/rows and recurring allocation counters reject',()=>{
  for(const mutate of [c=>c.pop(),c=>c[1].cpu.pop(),c=>c[1].role='canonical',c=>c[1].gpu[0].gpuPassTruncated=true,
    c=>c[1].gpu[0].gpuFrameMs=NaN,c=>c[0].counters[0].buffers=1]){
    const c=cohorts();mutate(c);assert.throws(()=>summarizeCohorts(c));
  }
});

// Synthetic protocol fixture with an authenticated historical shader; image,
// uniform and timing values are mocks, never new GPU acceptance evidence.
const archived=loadRocketEvidence(new URL('../docs/evidence/local-visibility-loop-direct-20261112/',import.meta.url),[]);
const canonical=archived.blob(archived.archive.cases.loop.files['probe/canonical.wgsl']).toString();
const ctx={window:{}};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),ctx);
const absent=buildLocalEmitterAbsenceSource(canonical,ctx.window.EngineWgslModuleSelector,{entryPoint:'directMain'});
function fixture(){
  const map=new Map(),put=(n,v)=>map.set(n,Buffer.isBuffer(v)?v:Buffer.from(JSON.stringify(v)));
  const pol=b=>({headlamp:b,lineLights:b}),snap=p=>({usable:true,effectivePolicy:p,pipelinePolicy:p});
  const reference={qaOnly:true,defaultActivated:false,state:'ready',error:null,frameOpen:false,initialPreparation:{mode:'candidate',snapshot:snap(pol(false))},frames:[]};
  reference.frames.push({index:0,realFrame:true,mode:'candidate',requested:pol(false),forwarded:pol(false),snapshot:snap(pol(false)),error:null});
  put('owner.json',{code:0,passed:true,deadlineExpired:false});put('probe/input-settings.json',{localEmitterDemandRhi:true});
  put('probe/source-provenance.json',{qaHooks:{beforeRendererLoad:true}});put('probe/report.json',{passed:true});
  put('probe/final-progress.json',{errors:[],diagnostics:[]});
  const module=s=>({sha256:sha(s),bytes:Buffer.byteLength(s)}),firstModules=[module(absent)],modules=[...firstModules,module(canonical)];
  map.set('probe/emitter-module-'+sha(absent)+'.wgsl',Buffer.from(absent));map.set('probe/emitter-module-'+sha(canonical)+'.wgsl',Buffer.from(canonical));
  put('probe/emitter-first-off.json',{firstSubmittedMs:10,firstCompletedMs:11,reflection:{base:'ready'},reference:structuredClone(reference),modules:firstModules});
  const firstUniform=Buffer.alloc(496);put('probe/emitter-first-off.uniform.bin',firstUniform);
  const states=[];
  for(const name of ['off','both-on']){
    const on=name==='both-on',state={name,headlamp:on?25:0,lineCount:on?2:0,cohorts:cohorts()};
    for(const c of state.cohorts){
      const prefix=`emitter-${name}-${c.index}-${c.role}`,image=Buffer.alloc(1024*640*4,on?2:1),hdr=Buffer.alloc(4096*320);
      if(on)hdr.writeUInt16LE(0x3c00,0);
      c.image={name:prefix,sha256:sha(image)};c.hdr={width:512,height:320,bytesPerRow:4096,bytes:hdr.length,sha256:sha(hdr)};
      put('probe/'+prefix+'.rgba',image);put('probe/'+prefix+'.hdr.bin',hdr);
      const u=Buffer.alloc(496);u.writeFloatLE(on?25:0,140);u.writeFloatLE(on?2:0,360);u.writeFloatLE(40*c.index,492);put('probe/'+prefix+'.uniform.bin',u);
      for(let i=0;i<40;i++){
        const p=c.role==='canonical'?pol(true):pol(on);
        reference.frames.push({index:reference.frames.length,realFrame:true,mode:c.role,requested:pol(on),forwarded:p,snapshot:snap(p),error:null});
      }
    }
    states.push(state);put('probe/emitter-state-'+name+'.json',state);
  }
  put('probe/emitter-cohorts.json',{sequence:order,warmFrames:12,measuredFrames:28,states,reference,errors:[],diagnostics:[]});
  put('probe/emitter-runtime.json',{reference,modules});
  return {map,put,run:()=>readEvidence('',{read:async n=>{assert.ok(map.has(n),'Missing fixture '+n);return map.get(n);}})};
}

test('offline reader verifies raw quality, uniforms and source reconstruction',async()=>{
  const result=await fixture().run();assert.equal(result.accepted,true);assert.equal(result.initialAbsenceModules,1);assert.equal(result.defaultActivated,false);
  assert.equal(result.qualityExact,true);assert.equal(result.firstCompletedMs,11);
});

test('repinned image/output/uniform/source and failed-owner controls reject',async()=>{
  for(const mutate of [
    f=>{const n='probe/emitter-off-1-candidate.uniform.bin',b=Buffer.from(f.map.get(n));b.writeFloatLE(1,140);f.put(n,b);},
    f=>{const n='probe/emitter-off-1-candidate.uniform.bin',b=Buffer.from(f.map.get(n));b.writeFloatLE(41,492);f.put(n,b);},
    f=>{const n='probe/emitter-off-1-candidate.hdr.bin',b=Buffer.from(f.map.get(n));b[0]=1;f.put(n,b);},
    f=>f.put('owner.json',{code:1,passed:false,deadlineExpired:false}),
    f=>f.map.set('probe/emitter-module-'+sha(absent)+'.wgsl',Buffer.from(absent+'\n')),
  ]){const f=fixture();mutate(f);await assert.rejects(f.run());}
});

test('cost failure returns rejection without disguising exact quality',async()=>{
  const f=fixture(),paired=JSON.parse(f.map.get('probe/emitter-cohorts.json'));
  for(const c of paired.states[0].cohorts)if(c.role==='candidate')for(const g of c.gpu)g.gpuFrameMs=12;
  f.put('probe/emitter-cohorts.json',paired);f.put('probe/emitter-state-off.json',paired.states[0]);
  const result=await f.run();assert.equal(result.accepted,false);assert.equal(result.qualityExact,true);
  assert.ok(result.states[0].failedGates.some(g=>g.gate==='steadyMedian'));
});

test('repinning a changed cohort HDR cannot waive raw equality; hidden capability fallback rejects',async()=>{
  for(const mode of ['hdr','fallback']){
    const f=fixture(),paired=JSON.parse(f.map.get('probe/emitter-cohorts.json'));
    if(mode==='hdr'){
      const n='probe/emitter-off-1-candidate.hdr.bin',b=Buffer.from(f.map.get(n));b.writeUInt16LE(0x3c00,0);
      f.put(n,b);paired.states[0].cohorts[1].hdr.sha256=sha(b);
      f.put('probe/emitter-state-off.json',paired.states[0]);
    }else{
      const r=paired.reference.frames[1];r.snapshot.effectivePolicy={headlamp:false,lineLights:false};
      r.snapshot.pipelinePolicy={headlamp:false,lineLights:false};
    }
    f.put('probe/emitter-cohorts.json',paired);await assert.rejects(f.run());
  }
});
