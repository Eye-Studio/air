import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {verifyLocalShadowRhi} from './local-shadow-method-rhi-evidence.mjs';
import {buildLocalVisibilityLoopSource} from '../shaders/webgpu/local-visibility-loop-source.mjs';

const stats=values=>{
  const a=[...values].sort((a,b)=>a-b);assert.ok(a.length&&a.every(v=>Number.isFinite(v)&&v>0));
  return{medianMs:a[Math.floor((a.length-1)/2)],p95Ms:a[Math.floor(a.length*.95)],maxMs:a.at(-1)};
};
export async function readLocalVisibilityLoopRhiEvidence(directory,{read:port=n=>readFile(resolve(directory,n))}={}){
  const base=await verifyLocalShadowRhi(port);assert.equal(base.visibilityLoop,true);
  const read=n=>port('probe/'+n),json=async n=>JSON.parse(await read(n));
  const r=await json('report.json'),pair=r.physicalResourceSharing.pair;
  assert.equal(pair.reuseEquivalentSource,true);
  const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  for(const row of pair.pipelines){
    const original=(await read(row.referenceFile)).toString(),expected=buildLocalVisibilityLoopSource(original,context.window.EngineWgslModuleSelector.functionRange);
    for(const a of row.alternatives){
      assert.equal((await read(a.sourceFile)).toString(),expected);
      assert.equal(a.reusedFromMethod,a.method===3?null:3);
    }
  }
  const states=[];
  for(const [index,setting]of r.cases.entries()){
    const groups={reference:[],candidate:[]},warm={reference:[],candidate:[]},medians={reference:[],candidate:[]};let hdr;
    for(const cohort of r.cohorts){
      const state=cohort.states[index],frames=state.gpu.map(g=>g.gpuFrameMs);
      groups[cohort.owner].push(...frames);warm[cohort.owner].push(...frames.slice(0,12));
      medians[cohort.owner].push(stats(frames.slice(12)).medianMs);
      const raw=await read(state.image+'.hdr.bin'),meta=await json(state.image+'.hdr.json');
      assert.equal(raw.length,4096*320);assert.equal(meta.width,512);assert.equal(meta.height,320);assert.equal(meta.bytesPerRow,4096);assert.equal(meta.bytes,raw.length);
      assert.equal(meta.sha256,createHash('sha256').update(raw).digest('hex'));
      if(!hdr){
        for(let offset=0;offset<raw.length;offset+=2)assert.notEqual(raw.readUInt16LE(offset)&0x7c00,0x7c00,'Nonfinite HDR component');
        hdr=raw;
      }
      assert.ok(raw.equals(hdr),'Exact complete pre-tonemap HDR '+state.image);
    }
    const a=stats(groups.reference),b=stats(groups.candidate);
    const allMedianRatio=b.medianMs/a.medianMs,allP95Ratio=b.p95Ms/a.p95Ms;
    const warmMaximumRatio=Math.max(...warm.candidate)/Math.max(...warm.reference);
    const sameRoleMedianSpread=Object.fromEntries(Object.entries(medians).map(([role,v])=>[role,Math.max(...v)/Math.min(...v)]));
    const pairs=[[0,1],[3,2],[4,5]].map(([a,b])=>{
      const values=i=>r.cohorts[i].states[index].gpu.slice(12).map(g=>g.gpuFrameMs);
      return stats(values(b)).medianMs/stats(values(a)).medianMs;
    });
    const steady=base.states[index];
    const accepted=steady.medianRatio<=1.05&&steady.p95Ratio<=1.05&&allMedianRatio<=1.05&&allP95Ratio<=1.05
      &&warmMaximumRatio<=1.05&&Object.values(sameRoleMedianSpread).every(v=>v<=1.05)&&pairs.every(v=>v<=1.05);
    states.push({...setting,...steady,allMedianRatio,allP95Ratio,warmMaximumRatio,sameRoleMedianSpread,pairs,accepted});
  }
  return{...base,hdrExact:true,states,performanceAccepted:states.every(s=>s.accepted),
    limits:'Real 94800-triangle/two-pose dry Lab, all4 methods, same resources/pipelines except2 local variants; not terrain/wet/browser/native/cold startup or full goal acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);const r=await readLocalVisibilityLoopRhiEvidence(process.argv[2]);
  console.log(JSON.stringify(r,null,2));if(!r.performanceAccepted)process.exitCode=1;
}
