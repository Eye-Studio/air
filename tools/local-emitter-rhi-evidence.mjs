import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';
const order=['canonical','candidate','candidate','canonical','canonical','candidate'];
const sha=b=>createHash('sha256').update(b).digest('hex');
const stats=a=>{
  const s=[...a].sort((a,b)=>a-b),q=p=>s[Math.ceil(p*s.length)-1];
  return {calls:s.length,medianMs:q(.5),p95Ms:q(.95),maximumMs:s.at(-1)};
};

/** Fixed 12 warm + 28 steady GPU rows; CPU/counters exist for steady only.
 * Same nearest-rank quantiles as summarizeMs. Cost failure is data, not error.
 */
export function summarizeCohorts(cohorts){
  assert.ok(Array.isArray(cohorts));assert.equal(cohorts.length,6);
  const steady={canonical:[],candidate:[]},all={canonical:[],candidate:[]},warm={canonical:[],candidate:[]},rows=[];
  for(const[index,c]of cohorts.entries()){
    assert.equal(c.index,index);assert.equal(c.role,order[index]);assert.equal(c.gpu.length,40);
    assert.equal(c.cpu.length,28);assert.equal(c.counters.length,28);
    const values=c.gpu.map(g=>{assert.ok(Number.isFinite(g.gpuFrameMs)&&g.gpuFrameMs>0);assert.equal(g.gpuPassTruncated,false);return g.gpuFrameMs;});
    for(const row of c.cpu)for(const k of ['submitMs','fencedMs'])assert.ok(Number.isFinite(row[k])&&row[k]>=0);
    for(const row of c.counters)for(const k of ['buffers','textures','writeTextureCalls'])assert.equal(row[k],0,'Timed recurring allocation/upload');
    steady[c.role].push(...values.slice(12));all[c.role].push(...values);warm[c.role].push(...values.slice(0,12));
    rows.push({index,role:c.role,steady:stats(values.slice(12)),inclusive:stats(values),warm:stats(values.slice(0,12))});
  }
  const canonical=stats(steady.canonical),candidate=stats(steady.candidate),inclusiveCanonical=stats(all.canonical),inclusiveCandidate=stats(all.candidate);
  const ratios={steadyMedian:candidate.medianMs/canonical.medianMs,steadyP95:candidate.p95Ms/canonical.p95Ms,
    inclusiveMedian:inclusiveCandidate.medianMs/inclusiveCanonical.medianMs,inclusiveP95:inclusiveCandidate.p95Ms/inclusiveCanonical.p95Ms,
    warmMaximum:Math.max(...warm.candidate)/Math.max(...warm.canonical)};
  const sameRoleSpread=Object.fromEntries(['canonical','candidate'].map(role=>{
    const a=rows.filter(r=>r.role===role).map(r=>r.steady.medianMs);return [role,Math.max(...a)/Math.min(...a)];
  }));
  const failedGates=[...Object.entries(ratios),...Object.entries(sameRoleSpread).map(([k,v])=>['sameRoleSpread.'+k,v])]
    .filter(([,v])=>v>1.05).map(([gate,ratio])=>({gate,ratio,limit:1.05}));
  return {canonical,candidate,inclusiveCanonical,inclusiveCandidate,ratios,sameRoleSpread,cohorts:rows,accepted:!failedGates.length,failedGates};
}

const policy=(h,l)=>({headlamp:h,lineLights:l});
function checkReference(reference){
  assert.equal(reference.qaOnly,true);assert.equal(reference.defaultActivated,false);assert.equal(reference.state,'ready');
  assert.equal(reference.error,null);assert.equal(reference.frameOpen,false);
  for(const[index,r]of reference.frames.entries()){
    assert.equal(r.index,index);assert.equal(r.realFrame,true);assert.equal(r.error,null);
    assert.ok(order.includes(r.mode));
    for(const p of [r.requested,r.forwarded])for(const k of ['headlamp','lineLights'])assert.equal(typeof p[k],'boolean');
    assert.deepEqual(r.forwarded,r.mode==='canonical'?policy(true,true):r.requested);
    assert.equal(r.snapshot.usable,true);
    for(const k of ['headlamp','lineLights']){
      assert.equal(typeof r.snapshot.effectivePolicy[k],'boolean');
      assert.ok(!r.snapshot.effectivePolicy[k]||r.forwarded[k],'Unexpected effective emitter');
    }
  }
}
function finiteHalf(bytes){for(let o=0;o<bytes.length;o+=2)assert.notEqual(bytes.readUInt16LE(o)&0x7c00,0x7c00,'Nonfinite HDR');}

export async function readLocalEmitterRhiEvidence(directory,{read:port=n=>readFile(resolve(directory,n))}={}){
  const read=n=>port('probe/'+n),json=async n=>JSON.parse(await read(n));
  const owner=JSON.parse(await port('owner.json'));assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  const settings=await json('input-settings.json');assert.equal(settings.localEmitterDemandRhi,true);
  const provenance=await json('source-provenance.json');assert.equal(provenance.qaHooks.beforeRendererLoad,true);
  const report=await json('report.json'),final=await json('final-progress.json');assert.equal(report.passed,true);
  assert.deepEqual(final.errors,[]);assert.deepEqual(final.diagnostics,[]);
  const paired=await json('emitter-cohorts.json');assert.deepEqual(paired.sequence,order);assert.equal(paired.warmFrames,12);assert.equal(paired.measuredFrames,28);
  assert.deepEqual(paired.errors,[]);assert.deepEqual(paired.diagnostics,[]);checkReference(paired.reference);
  assert.deepEqual(paired.states.map(s=>s.name),['off','both-on']);
  assert.ok(paired.reference.frames.length>=480);
  const timed=paired.reference.frames.slice(-480),results=[];let offHdr;
  for(const[stateIndex,state]of paired.states.entries()){
    const on=state.name==='both-on';assert.equal(state.headlamp,on?25:0);assert.equal(state.lineCount,on?2:0);
    assert.deepEqual(await json('emitter-state-'+state.name+'.json'),state);
    const cost=summarizeCohorts(state.cohorts);let baselineImage,baselineHdr,baselineUniform,phase;
    for(const c of state.cohorts){
      const name=`emitter-${state.name}-${c.index}-${c.role}`;assert.equal(c.image.name,name);
      const image=await read(name+'.rgba');assert.equal(image.length,1024*640*4);assert.equal(sha(image),c.image.sha256);
      const hdr=await read(name+'.hdr.bin');assert.equal(hdr.length,4096*320);assert.equal(c.hdr.width,512);assert.equal(c.hdr.height,320);
      assert.equal(c.hdr.bytesPerRow,4096);assert.equal(c.hdr.bytes,hdr.length);assert.equal(c.hdr.sha256,sha(hdr));finiteHalf(hdr);
      baselineImage??=image;baselineHdr??=hdr;assert.ok(image.equals(baselineImage));assert.ok(hdr.equals(baselineHdr));
      const u=await read(name+'.uniform.bin');assert.equal(u.length,496);
      for(let o=0;o<496;o+=4)assert.ok(Number.isFinite(u.readFloatLE(o)));
      assert.equal(u.readFloatLE(35*4),on?25:0);assert.equal(u.readFloatLE(90*4),on?2:0);
      const tick=u.readFloatLE(123*4);assert.ok(Number.isSafeInteger(tick)&&tick>=0);phase??=tick%4;assert.equal(tick%4,phase);
      baselineUniform??=u;assert.ok(u.subarray(0,492).equals(baselineUniform.subarray(0,492)),'Only stochastic tick may differ');
      for(const r of timed.slice(stateIndex*240+c.index*40,stateIndex*240+(c.index+1)*40)){
        assert.equal(r.mode,c.role);assert.deepEqual(r.requested,policy(on,on));
        assert.deepEqual(r.snapshot.effectivePolicy,r.forwarded,'Timed role must already be effective');
        assert.deepEqual(r.snapshot.pipelinePolicy,r.forwarded,'Timed role must use matching shader capabilities');
      }
    }
    if(!on)offHdr=baselineHdr;else assert.ok(!baselineHdr.equals(offHdr),'Combined local-light HDR witness');
    results.push({name:state.name,...cost});
  }
  const first=await json('emitter-first-off.json');assert.equal(first.reflection.base,'ready');checkReference(first.reference);
  assert.ok(first.firstSubmittedMs>0&&Number.isFinite(first.firstSubmittedMs));
  assert.ok(Number.isFinite(first.firstCompletedMs)&&first.firstCompletedMs>=first.firstSubmittedMs);
  assert.equal(first.reference.initialPreparation.mode,'candidate');assert.deepEqual(first.reference.initialPreparation.snapshot.effectivePolicy,policy(false,false));
  assert.ok(first.reference.frames.every(r=>r.mode==='candidate'));
  const firstUniform=await read('emitter-first-off.uniform.bin');assert.equal(firstUniform.length,496);
  assert.equal(firstUniform.readFloatLE(140),0);assert.equal(firstUniform.readFloatLE(360),0);
  const runtime=await json('emitter-runtime.json');checkReference(runtime.reference);
  const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector,full=[],sources=new Map();
  for(const row of runtime.modules){
    const source=(await read('emitter-module-'+row.sha256+'.wgsl')).toString();assert.equal(sha(source),row.sha256);assert.equal(Buffer.byteLength(source),row.bytes);
    sources.set(row.sha256,source);
    if(/\bfn shade(?:Local)?Internal\(/.test(source)&&!source.includes('localEmitterAbsenceSource:'))full.push(source);
  }
  let affected=0;
  for(const row of first.modules){
    const source=sources.get(row.sha256);assert.ok(source);assert.equal(Buffer.byteLength(source),row.bytes);
    if(!/\bfn shade(?:Local)?Internal\(/.test(source))continue;
    affected++;assert.ok(source.startsWith('// localEmitterAbsenceSource:v1\n'));
    for(const name of ['shadeLocalInternal','shadeInternal'])if(new RegExp('\\bfn '+name+'\\(').test(source)){
      const text=selector.functionRange(source,name).text;
      assert.ok(!text.includes('playerLightPosIntensity'));assert.ok(!text.includes('lineLightCount()'));
    }
    assert.ok(full.some(canonical=>{
      for(const m of canonical.matchAll(/@compute[\s\S]*?\bfn\s+(\w+)\s*\(/g)){
        try{if(buildLocalEmitterAbsenceSource(canonical,selector,{entryPoint:m[1]})===source)return true;}catch{}
      }
      return false;
    }),'Initial absence module must reconstruct from a retained canonical module');
  }
  assert.ok(affected>0);
  return {states:results,accepted:results.every(s=>s.accepted),qualityExact:true,combinedLightWitness:true,
    firstSubmittedMs:first.firstSubmittedMs,firstCompletedMs:first.firstCompletedMs,initialAbsenceModules:affected,defaultActivated:false,
    scope:'Only cohort-last-frame RGBA/HDR quality and same-RHI ABBAAB cost; combined light witness, not independent emitters. No all-frame output, cold-cache, browser FPS or deployment acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);const result=await readLocalEmitterRhiEvidence(process.argv[2]);console.log(JSON.stringify(result,null,2));if(!result.accepted)process.exitCode=1;
}
