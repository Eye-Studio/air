import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeShadowPhaseFusionCost} from '../tools/helpers/direct-shadow-phase-fusion-cost-summary.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=readFileSync(new URL('../docs/evidence/direct-shadow-phase-fusion-point-cost-20261116.zip',import.meta.url));
assert.equal(archive.length,11994542);
assert.equal(sha(archive),'67c8a0867803ce065ea56af2ff49d74d2bd5b38ab50a7db3060366de5ea64254');
const files=unzipSync(archive),manifest=JSON.parse(Buffer.from(files['manifest.json']));
assert.equal(manifest.version,1);
const read=name=>{
  const ref=manifest.paths[name];assert.ok(ref,name);
  const b=Buffer.from(files['blobs/'+ref.sha256]);assert.equal(b.length,ref.bytes);assert.equal(sha(b),ref.sha256);return b;
};
const json=name=>JSON.parse(read(name)),prefix='run/probe/';
const report=json(prefix+'report.json');

test('actual ready point-v3 full Direct run retains exact frames and independently replayable failed cost gates',()=>{
  const owner=json('run/owner.json');assert.equal(owner.pid,17904);assert.equal(owner.code,0);
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.variant,'phase-fusion-cost');assert.equal(report.baseline,'legacy-query-lanes');
  assert.equal(report.canonicalParityVerified,false);assert.equal(report.globalRelief,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.fixtureRealdata.pointDetail,true);assert.equal(report.fixtureRealdata.pointStatus.status,'ready');
  assert.equal(report.fixtureRealdata.reliefVersion,3);
  const packet=read(prefix+'scene-18.bin');assert.equal(packet.length,11833716);assert.equal(packet.readFloatLE(0),3);
  for(const [path,pin] of Object.entries(report.pins)){
    const bytes=read(prefix+path);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const outputs=new Map(),records=[];
  for(const r of report.records){
    const key=`mode-${r.mode}-${r.name}-${r.sample}`;
    const output=read(prefix+key+'.bin'),ticks=read(prefix+key+'-timestamps.bin');
    assert.equal(output.length,320*192*8);assert.equal(ticks.length,16);
    assert.ok(ticks.readBigUInt64LE(8)>ticks.readBigUInt64LE(0));
    const gpuMs=Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6;
    assert.equal(r.gpuMs,gpuMs);
    if(outputs.has(r.mode))assert.deepEqual(output,outputs.get(r.mode));else outputs.set(r.mode,output);
    records.push({...r,gpuMs,exact:true});
  }
  const summary=summarizeShadowPhaseFusionCost(records);
  assert.deepEqual(summary,json(prefix+'cost-summary.json'));assert.equal(summary.passed,false);
  assert.deepEqual(summary.states.filter(s=>!s.passed).map(s=>s.mode),[0,.5]);
  assert.ok(summary.states[0].ratios.steadyMedian>1.05);
  assert.ok(summary.states[1].ratios.warmMaximum>1.05);
  for(const [a,b,path,field] of [[0,-1,'local-light-witness.json','headlampWitnessChannels'],
    [-1,-2,'emitter-batch-witness.json','lineWitnessChannels']]){
    let witness=0;for(let i=0;i<320*192;i++)for(let c=0;c<3;c++)
      if(outputs.get(a).readUInt16LE(i*8+c*2)!==outputs.get(b).readUInt16LE(i*8+c*2))witness++;
    assert.equal(json(prefix+path)[field],witness);assert.ok(witness>100);
  }
});

test('executed fused and reference modules rebuild from the current canonical graph without weaker field source',async()=>{
  const h=await loadRayTransport('direct'),params=json(prefix+'direct-params.json');
  assert.equal(params.globalRelief,true);assert.equal(params.lineLighting,true);
  const base=h.manifest.buildDirectTransportWGSL(h.ray,params);
  const original=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
  const fused=fuseDirectShadowQueryPhases(original,h.window.EngineWgslModuleSelector);
  for(const [name,g] of [['baseline',original],['candidate',fused]])for(const stage of g.manifest.stageCatalog)
    assert.equal(read(prefix+name+'-'+stage.id+'.wgsl').toString(),g.files[stage.file]);
});
