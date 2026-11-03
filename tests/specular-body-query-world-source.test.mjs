import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('./helpers/specular-body-query-world.mjs',import.meta.url),'utf8');
function fixture({afterInfo,afterPipeline,afterRunner,pipelineError}={}) {
  const original={getBindGroupLayout:i=>({i})}, replacement={};
  const pipelineMap={specularExpand:original};
  const bank={pipelines:pipelineMap};
  const tap={lastWorldArgs:[null,bank]};
  const counters={pipelines:0,scopes:0,prepare:0,disposed:0};
  const state={tap,sources:{get:p=>p===original?{code:'actual original',entryPoint:'specularMain'}:undefined},
    signal:new AbortController().signal,transportSwitch:{prepare(){counters.prepare++;},setMode(){},getStatus(){return{};}},
    device:{
      createShaderModule(){return{async getCompilationInfo(){afterInfo?.({bank,tap,replacement});return{messages:[]};}};},
      pushErrorScope(){counters.scopes++;},async popErrorScope(){counters.scopes--;return null;},
      createPipelineLayout:value=>value,
      async createComputePipelineAsync(){counters.pipelines++;afterPipeline?.({bank,tap,replacement});if(pipelineError)throw pipelineError;return{};},
    }};
  let captured;
  const runner={getStatus:()=>({ready:true}),async dispose(){counters.disposed++;}};
  const create=async options=>{captured=options;afterRunner?.({bank,tap,replacement});return runner;};
  const build=()=>({files:{'specular-body-query.wgsl':'actual body','specular-expand.wgsl':'actual seeded'}});
  const prepare=new Function('splitSpecularBodyQuery','createFrameSourceVariant','window',
    source.replace(/^import[^\n]+\n/gm,'').replace('export async function','async function')+'\nreturn prepareSpecularBodyQueryWorld;')(
      build,create,{EngineWgslModuleSelector:{functionRange(){}}});
  return {state,counters,pipelineMap,get captured(){return captured;},run:()=>prepare(state,{originalStages:[{id:'specularExpand',file:'specular-expand.wgsl'}]},()=>{})};
}

test('world preparation pins the pipeline map and leaves other sources unchanged',async()=>{
  const f=fixture();const runner=await f.run();
  assert.equal(f.captured.context.pipelines,f.pipelineMap);
  assert.equal(f.captured.transform('keep',null,'directPrepare'),'keep');
  assert.equal(f.captured.transform('old',null,'specularExpand'),'actual seeded');
  assert.equal(f.counters.scopes,0);assert.equal(f.counters.prepare,1);
  assert.equal(runner.getStatus().ready,true);
});

test('source publication during module-info await rejects before GPU pipeline creation',async()=>{
  const f=fixture({afterInfo:({bank,replacement})=>{bank.pipelines=replacement;}});
  await assert.rejects(f.run(),/Source bank changed/);
  assert.equal(f.counters.pipelines,0);assert.equal(f.counters.prepare,0);
});

test('in-place stage replacement during body compilation rejects before transport preparation',async()=>{
  const f=fixture({afterPipeline:({bank,replacement})=>{bank.pipelines.specularExpand=replacement;}});
  await assert.rejects(f.run(),/Source bank changed/);
  assert.equal(f.counters.prepare,0);assert.equal(f.counters.scopes,0);
});

test('late bank publication disposes completed runner before publishing it',async()=>{
  const f=fixture({afterRunner:({bank,replacement})=>{bank.pipelines=replacement;}});
  await assert.rejects(f.run(),/Source bank changed/);
  assert.equal(f.counters.disposed,1);assert.equal(f.counters.scopes,0);
});

test('pipeline failure drains its validation scope without creating a transport',async()=>{
  const error=Error('pipeline failed'),f=fixture({pipelineError:error});
  await assert.rejects(f.run(),error);
  assert.equal(f.counters.scopes,0);assert.equal(f.counters.prepare,0);
});
