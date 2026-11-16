import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';

const bytes=readFileSync(new URL('../docs/evidence/direct-shadow-phase-fusion-20261116.zip',import.meta.url));
assert.equal(bytes.length,528292);
assert.equal(createHash('sha256').update(bytes).digest('hex'),'d00cfa3541a2778436806a1195b257b32bcf518ba0714f17faaabb8c041e3e5c');
const files=unzipSync(bytes),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
const json=name=>JSON.parse(read(name));
const h=await loadRayTransport('direct');

for(const role of ['e1','e9'])test(`actual ${role} fused query scratch and colors retain nonvacuous GPU evidence`,()=>{
  const prefix=role+'/probe/',report=json(prefix+'report.json'),cases=json(prefix+'cases.json');
  const owner=json(role+'/owner.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.adapter.vendor,'nvidia');assert.deepEqual(report.errors,[]);
  assert.equal(report.fusion,true);assert.equal(report.globalRelief,false);assert.equal(report.syntheticPrimaryHits,true);
  assert.equal(report.lineLighting,role==='e9');assert.equal(report.records.length,21);assert.equal(cases.length,21);
  assert.equal(new Set(cases.map(c=>c.name)).size,21);
  let blocked=0,clear=0;
  for(const c of cases){
    const record=report.records.find(r=>r.name===c.name);assert.ok(record);
    const candidate=read(prefix+c.name+'-candidate.bin'),legacy=read(prefix+c.name+'-legacy.bin');
    const reference=read(prefix+c.name+'-reference.bin');
    assert.equal(candidate.length,91*240);assert.equal(reference.length,91*16);
    assert.deepEqual(candidate,legacy);assert.equal(record.scratchBitExact,true);
    assert.equal(record.comparedScratchBytes,candidate.length);
    const negative=c.omitPrepare||c.invalidCount||c.invalidState;
    let errors=0,caseBlocked=0,caseClear=0;
    for(let i=0;i<91;i++){
      if(candidate.readUInt32LE(i*240+28)!==0)errors++;
      if(!negative){
        const count=candidate.readUInt32LE(i*240+24);assert.ok(count<=5);
        for(let lane=0;lane<count;lane++){
          const state=candidate.readUInt32LE(i*240+80+lane*32+12);
          assert.ok(state===1||state===4);caseBlocked+=state===1;caseClear+=state===4;
        }
        for(let k=0;k<3;k++){
          assert.ok(Number.isFinite(candidate.readFloatLE(i*240+k*4)));
          assert.equal(candidate.readUInt32LE(i*240+k*4),reference.readUInt32LE(i*16+k*4));
        }
      }
    }
    assert.equal(errors,record.queryErrors);assert.equal(errors>0,Boolean(negative));
    assert.equal(record.blockedLanes,caseBlocked);assert.equal(record.clearLanes,caseClear);
    blocked+=caseBlocked;clear+=caseClear;
  }
  assert.equal(report.scratchBlockedWitnesses,blocked);assert.ok(blocked>0);
  assert.equal(report.scratchClearWitnesses,clear);assert.ok(clear>0);
  for(const [field,a,b] of [['bodyWitnessChannels','body-disabled','body-blocker'],
    ['bvhWitnessChannels','triangle-bvh-disabled','triangle-bvh'],
    ['additionalLightWitnessChannels','max-eight-off','off']]){
    const positive=read(prefix+a+'-reference.bin'),negative=read(prefix+b+'-reference.bin');let witness=0;
    for(let i=0;i<91;i++)for(let k=0;k<3;k++)if(positive.readFloatLE(i*16+k*4)-negative.readFloatLE(i*16+k*4)>.001)witness++;
    assert.equal(report[field],witness);assert.equal(witness>0,field!=='additionalLightWitnessChannels'||role==='e9');
  }
  const base=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,globalRelief:false,
    orbitalGeometry:false,primaryWater:false,lineLighting:role==='e9',cloudTransport:false,pruneStageFunctions:false});
  const original=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
  const fused=fuseDirectShadowQueryPhases(original,h.window.EngineWgslModuleSelector);
  assert.equal(read(prefix+'directShadowQuery.wgsl').toString(),fused.files['direct-shadow-query.wgsl']);
  for(const id of ['directShadowBody','directShadowCharacter']){
    const stage=original.manifest.stageCatalog.find(s=>s.id===id);
    assert.equal(read(prefix+'legacy-'+id+'.wgsl').toString(),original.files[stage.file]);
  }
});
