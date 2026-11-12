import assert from 'node:assert/strict';

/** API promise intervals only. They include driver work and callback scheduling;
 * they do not isolate compiler CPU time or establish cold-cache speedup. */
export function compilationPrioritySummary(events){
  assert.ok(Array.isArray(events)&&events.length>0);
  const records=new Map();
  for(const event of events){
    assert.ok(Number.isSafeInteger(event.id)&&event.id>=0&&typeof event.kind==='string');
    assert.ok(Number.isFinite(event.startMs)&&event.startMs>=0);
    const row=records.get(event.id)??{};
    if(event.endMs===undefined){assert.equal(row.begin,undefined);row.begin=event;}
    else{assert.equal(row.end,undefined);assert.ok(Number.isFinite(event.endMs)&&event.endMs>=event.startMs);assert.ok(['resolved','rejected'].includes(event.status));row.end=event;}
    records.set(event.id,row);
  }
  const complete=[];
  for(const {begin,end}of records.values()){
    assert.ok(begin&&end,'Unfinished API interval');
    const {endMs,status,error,...identity}=end;
    assert.deepEqual(identity,begin,'API interval identity drift');
    complete.push({...end,durationMs:endMs-end.startMs});
  }
  const labels=row=>[row.label,...(row.stages??[]).map(stage=>stage.module?.label)].filter(Boolean);
  const mandatory=complete.filter(row=>labels(row).some(label=>['post-main','post-tiles','blit-main'].includes(label)));
  for(const label of ['post-main','post-tiles','blit-main'])assert.ok(mandatory.some(row=>labels(row).includes(label)),'Missing mandatory family '+label);
  const reflectionEntry=name=>/^(?:glass|specular|glossy|indirect)Main$/.test(name);
  const reflectionHashes=new Set(complete.flatMap(row=>(row.stages??[]).filter(stage=>reflectionEntry(stage.entryPoint)).map(stage=>stage.module?.sha256)).filter(Boolean));
  // World atmosphere is also part of mandatory core preparation; do not count
  // that legitimate early work as an eager optional-reflection submission.
  const reflection=complete.filter(row=>labels(row).some(label=>/^pro-(?:glass|specular|glossy|indirect)(?:-|$)/.test(label))
    ||(row.stages??[]).some(stage=>reflectionEntry(stage.entryPoint))||reflectionHashes.has(row.sha256));
  assert.ok(reflection.length>0,'Missing reflection API work');
  const mandatoryEndMs=Math.max(...mandatory.map(row=>row.endMs));
  const reflectionStartMs=Math.min(...reflection.map(row=>row.startMs));
  const overlaps=[];
  for(const a of mandatory)for(const b of reflection)if(Math.max(a.startMs,b.startMs)<Math.min(a.endMs,b.endMs))overlaps.push({mandatoryId:a.id,reflectionId:b.id});
  const pipelines=complete.filter(row=>/create(?:Compute|Render)Pipeline/.test(row.kind));
  return {apiIntervals:complete.length,allResolved:complete.every(row=>row.status==='resolved'),mandatoryEndMs,reflectionStartMs,
    mandatoryBeforeReflection:mandatoryEndMs<=reflectionStartMs,overlaps,
    longestPipelines:pipelines.sort((a,b)=>b.durationMs-a.durationMs).slice(0,8).map(row=>({id:row.id,kind:row.kind,labels:labels(row),
      entryPoints:(row.stages??[]).map(stage=>stage.entryPoint),moduleSha256:(row.stages??[]).map(stage=>stage.module?.sha256??null),durationMs:row.durationMs})),
    scope:'Observed API invocation/completion ordering, not isolated driver compilation, cold-cache startup or game FPS'};
}
