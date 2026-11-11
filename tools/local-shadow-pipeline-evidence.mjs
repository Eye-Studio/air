import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {readLocalShadowNsight} from './local-shadow-nsight-evidence.mjs';
import {parseNsightRegimes} from './analyze-nsight-regimes.mjs';

export async function readLocalShadowPipelineEvidence(directory){
  const read=typeof directory==='function'?directory:name=>readFile(resolve(directory,name));
  const base=await readLocalShadowNsight(read),guard=JSON.parse(await read('guard.json'));
  assert.equal(guard.pipelineLabels,true);
  const pipelines=JSON.parse(await read('probe/profile-pipelines.json')),map=new Map();
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  for(const p of pipelines){
    assert.match(p.id,/^p\d+$/);assert.ok(!map.has(p.id));
    const bytes=await read('probe/module-'+p.sourceSha256+'.wgsl');
    assert.equal(createHash('sha256').update(bytes).digest('hex'),p.sourceSha256);
    let stage=null;
    if(p.entryPoint==='specularMain'){
      const body=window.EngineWgslModuleSelector.functionRange(bytes.toString(),p.entryPoint).text;
      const names=[['prepare','specularStagePrepare('],['expand','traceScene('],['local','specularLightLeaf('],
        ['solar','specularSolarLight('],['compose','specularCompactMix(']].filter(([,token])=>body.includes(token));
      assert.equal(names.length,1,'Unambiguous actual entry-point classification');stage=names[0][0];
    }
    map.set(p.id,{...p,stage});
  }
  const regimes=parseNsightRegimes((await read('trace/BASE_UNLOCKED/GPUTRACE_REGIMES.xls')).toString()).rows;
  const lines=(await read('trace/BASE_UNLOCKED/D3DPERF_EVENTS.xls')).toString().replace(/^\uFEFF/,'').trim().split(/\r?\n/).slice(1);
  assert.equal(lines.length,regimes.length);let parent='';const rows=[];
  for(const [i,line]of lines.entries()){
    const [name,value]=line.split('\t'),child=/^\s/.test(name),label=child?parent+'/'+name.trim():name;
    if(!child)parent=name;
    assert.equal(label,regimes[i].label,'Join events to counters by exact ordered full label');
    const ms=Number(value);assert.ok(Number.isFinite(ms)&&ms>=0);
    const match=label.match(/^AirLocalProfile\/(reference|candidate)\/specular-tiled-light-transport\/AirLocalPipeline\/\1\/(p\d+)$/);
    if(match){const pipeline=map.get(match[2]);assert.ok(pipeline?.stage);rows.push({role:match[1],pipeline,ms,metrics:regimes[i].metrics});}
  }
  const roles={};
  for(const role of ['reference','candidate']){
    roles[role]={};
    for(const stage of ['prepare','expand','local','solar','compose']){
      const selected=rows.filter(r=>r.role===role&&r.pipeline.stage===stage);assert.equal(selected.length,24);
      assert.equal(new Set(selected.map(r=>r.pipeline.id)).size,1);
      const values=selected.map(r=>r.metrics['GPUTrace.PCSampler.tpc__warps_issue_stalled_long_scoreboard_pipe_l1tex.avg.per_cycle_elapsed']);
      assert.ok(values.every(v=>typeof v==='number'&&Number.isFinite(v)));
      roles[role][stage]={id:selected[0].pipeline.id,sourceSha256:selected[0].pipeline.sourceSha256,records:24,
        instrumentedChildMsPerFrame:selected.reduce((s,r)=>s+r.ms,0)/6,
        l1texScoreboardUnweightedMean:values.reduce((a,b)=>a+b,0)/24};
    }
  }
  for(const stage of ['prepare','expand','solar','compose'])assert.deepEqual(
    [roles.reference[stage].id,roles.reference[stage].sourceSha256],[roles.candidate[stage].id,roles.candidate[stage].sourceSha256]);
  assert.notEqual(roles.reference.local.sourceSha256,roles.candidate.local.sourceSha256);
  return{roles,parent:base,performanceAccepted:false,
    limits:'Instrumented per-stage attribution, not source-PC/SASS/register/occupancy causality or uninstrumented P95 acceptance; do not sum parent and child ranges'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await readLocalShadowPipelineEvidence(process.argv[2]),null,2));
