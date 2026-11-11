import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {validateRocketViewSweep} from './rocket-rhi-view-evidence.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

/** Verifies a retained full-RHI candidate/reference capture, not browser FPS. */
export function verifyPrimaryTailRhiEvidence(file,json){
  const settings=json('probe/input-settings.json'),report=json('probe/report.json'),owner=json('owner.json');
  assert.equal(settings.primaryTail,true);assert.equal(settings.primaryTailReference,true);
  assert.notEqual(settings.primaryTailTimings,true,'Split diagnostic stages do not qualify ordinary performance');
  assert.equal(report.passed,true);assert.equal(report.primaryTail,true);
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  for(const path of ['probe/final-progress.json','probe/witness.json']){
    assert.deepEqual(json(path).errors,[]);assert.deepEqual(json(path).diagnostics,[]);
  }
  const ready=json('probe/prepared-status.json');assert.equal(ready.core.state,'ready');assert.equal(ready.reflection.base,'ready');assert.equal(ready.gpuTiming.available,true);
  assert.doesNotMatch(file('stderr.log').toString(),/Error:|device lost|failed to load/i);
  const sweep=json('probe/view-sweep.json'),images={};
  const image=name=>{
    const png=PNG.sync.read(file('probe/'+name+'.png'));
    assert.equal(png.width,1024);assert.equal(png.height,640);return Buffer.from(png.data);
  };
  for(const state of sweep.states)images[state.image.name]=image(state.image.name);
  const {states:views}=validateRocketViewSweep(sweep,images,settings),comparisons=[];
  for(const state of sweep.states){
    const name=state.name,comparison=json('probe/tail-comparison-'+name+'.json');
    const candidate=images[state.image.name],reference=image('reference-'+name),repeat=image('repeat-'+name);
    assert.equal(comparison.name,name);
    for(const [key,bytes]of [['candidate',candidate],['reference',reference],['repeat',repeat]])assert.equal(comparison[key+'Sha256'],sha(bytes));
    assert.ok(candidate.equals(repeat),'Repeated candidate pixels changed');
    assert.ok(candidate.equals(reference),'Candidate differs from completed scalar full-frame reference');
    for(const prefix of ['view-','reference-','repeat-']){
      const {header,stats}=json('probe/tail-'+prefix+name+'.json');
      assert.equal(header.overflow,0);assert.equal(header.pending,0);assert.equal(header.invalid,0);
      assert.ok(Number.isSafeInteger(header.count)&&header.count>=0&&header.count<=stats.capacity);
      assert.equal(stats.buffers,3);assert.equal(stats.capacity,512*320);
      if(prefix==='view-'&&name==='horizon')assert.ok(header.count>0,'A real continued-ray witness is required');
    }
    assert.equal(comparison.referenceGpu.length,40);
    for(const frame of comparison.referenceGpu){
      assert.equal(frame.gpuPassTruncated,false);assert.ok(Number.isFinite(frame.gpuFrameMs)&&frame.gpuFrameMs>0);
    }
    comparisons.push({name,candidate:views.find(v=>v.name===name).gpu,
      reference:summarizeMs(comparison.referenceGpu.slice(12).map(f=>f.gpuFrameMs))});
  }
  return{fullFrameExact:true,completedQueues:true,comparisons,performanceQualified:false,browserFpsQualified:false,
    scope:'Sequential offscreen full-RHI exact-image evidence, not paired cost or ordinary browser performance.'};
}
