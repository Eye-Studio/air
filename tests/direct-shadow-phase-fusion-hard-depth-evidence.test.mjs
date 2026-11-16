import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeShadowPhaseFusionCost} from '../tools/helpers/direct-shadow-phase-fusion-cost-summary.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';
import {createDirectShadowPhaseFusionDepthResolver} from '../shaders/webgpu/direct-shadow-phase-fusion-depth.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=readFileSync(new URL('../docs/evidence/direct-shadow-phase-fusion-hard-depth-20261116.zip',import.meta.url));
assert.equal(archive.length,290164);
assert.equal(sha(archive),'cff64c018dca56faa0be55eedcf1cc7f3d51c0b7ff548db93c2ba8fa7e818bf4');
const files=unzipSync(archive),manifest=JSON.parse(Buffer.from(files['manifest.json']));
assert.equal(manifest.version,1);
assert.equal(manifest.base.path,'docs/evidence/direct-shadow-phase-fusion-point-cost-20261116.zip');
const baseBytes=readFileSync(new URL('../'+manifest.base.path,import.meta.url));
assert.equal(sha(baseBytes),'67c8a0867803ce065ea56af2ff49d74d2bd5b38ab50a7db3060366de5ea64254');
assert.equal(manifest.base.sha256,sha(baseBytes));
const base=unzipSync(baseBytes),read=name=>{
  const ref=manifest.paths[name];assert.ok(ref,name);
  const b=Buffer.from(files['blobs/'+ref.sha256]??base['blobs/'+ref.sha256]);
  assert.equal(b.length,ref.bytes);assert.equal(sha(b),ref.sha256);return b;
};
const json=name=>JSON.parse(read(name)),p='run/probe/',report=json(p+'report.json');
const h=await loadRayTransport('direct'),params=json(p+'direct-params.json');
const lane=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,params));
const fused=fuseDirectShadowQueryPhases(lane,h.window.EngineWgslModuleSelector);
const resolve=createDirectShadowPhaseFusionDepthResolver(lane,fused,h.window.EngineWgslModuleSelector);

test('actual hard-depth point-v3 cohort replays all output/timestamp acceptance without deleting prior rejection',()=>{
  const owner=json('run/owner.json');assert.equal(owner.pid,9624);assert.equal(owner.code,0);
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.variant,'phase-fusion-hard-depth-cost');assert.equal(report.fusionDepthPolicy,true);
  assert.equal(report.baseline,'legacy-query-lanes');assert.equal(report.canonicalParityVerified,false);
  assert.equal(report.fixtureRealdata.pointDetail,true);assert.equal(report.fixtureRealdata.reliefVersion,3);
  assert.equal(report.fixtureRealdata.pointStatus.status,'ready');assert.deepEqual(report.errors,[]);
  for(const [path,pin] of Object.entries(report.pins)){
    const bytes=read(p+path);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  assert.equal(read(p+'scene-18.bin').length,11833716);assert.equal(read(p+'scene-18.bin').readFloatLE(0),3);
  const outputs=new Map(),records=[];
  for(const r of report.records){
    const key=`mode-${r.mode}-${r.name}-${r.sample}`,output=read(p+key+'.bin'),ticks=read(p+key+'-timestamps.bin');
    assert.equal(output.length,320*192*8);assert.equal(ticks.length,16);
    const gpuMs=Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6;
    assert.ok(gpuMs>0);assert.equal(r.gpuMs,gpuMs);
    if(outputs.has(r.mode))assert.deepEqual(output,outputs.get(r.mode));else outputs.set(r.mode,output);
    records.push({...r,gpuMs,exact:true});
  }
  const summary=summarizeShadowPhaseFusionCost(records);
  assert.deepEqual(summary,json(p+'cost-summary.json'));assert.equal(summary.passed,true);
  assert.ok(summary.states[0].ratios.steadyMedian<1);
  const priorManifest=JSON.parse(Buffer.from(base['manifest.json']));
  const priorSummary=priorManifest.paths[p+'cost-summary.json'];
  assert.equal(JSON.parse(Buffer.from(base['blobs/'+priorSummary.sha256])).passed,false);
  for(const [a,b,path,field] of [[0,-1,'local-light-witness.json','headlampWitnessChannels'],
    [-1,-2,'emitter-batch-witness.json','lineWitnessChannels']]){
    let witness=0;for(let i=0;i<320*192;i++)for(let c=0;c<3;c++)
      if(outputs.get(a).readUInt16LE(i*8+c*2)!==outputs.get(b).readUInt16LE(i*8+c*2))witness++;
    assert.equal(json(p+path)[field],witness);assert.ok(witness>100);
  }
});

test('every captured candidate launch matches source-bound depth and archived packed F32 mode',()=>{
  let checked=0,hardQueries=0,otherQueries=0;
  for(const r of report.records){
    if(r.name!=='candidate'){assert.equal(r.dispatches,undefined);continue;}
    const mode=read(p+`mode-${r.mode}-frame.bin`).readFloatLE(14*4);
    assert.equal(mode,Math.fround(Math.max(r.mode,0)));
    const depths=resolve(mode);assert.equal(depths.length,32);assert.equal(r.dispatches.length,64);
    r.dispatches.forEach((args,i)=>{
      assert.deepEqual(args,[i<32?32:8,24,depths[i%32]]);
      if(fused.manifest.executionStageIds[i%32]==='directShadowQuery'){
        if(mode<.5){assert.equal(args[2],1);hardQueries++;}
        else{assert.equal(args[2],5);otherQueries++;}
      }
      checked++;
    });
  }
  assert.equal(checked,20480);assert.equal(hardQueries,2160);assert.equal(otherQueries,3600);
});

test('all executed shader modules are unchanged, and only scheduling policy is new',()=>{
  for(const [name,g] of [['baseline',lane],['candidate',fused]])for(const s of g.manifest.stageCatalog)
    assert.equal(read(p+name+'-'+s.id+'.wgsl').toString(),g.files[s.file]);
});
