import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {splitPostTileStages} from '../shaders/webgpu/post-tile-stages.mjs';
import {requireExactTileOutput} from '../tools/post-tile-stages-gpu.mjs';

test('actual tile split retains exact reachable bodies and removes sibling',()=>{
  const window={};
  for(const path of ['post.js','wgsl-module-selector.js'])
    vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/'+path,import.meta.url),'utf8'),{window});
  const source=window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL();
  const selector=window.EngineWgslModuleSelector, split=splitPostTileStages(source,selector);
  for(const entry of Object.keys(split)){
    assert.equal(selector.functionRange(split[entry],entry).text,selector.functionRange(source,entry).text);
    assert.ok(split[entry].length<source.length);
    for(const helper of ['tileDims','decodeDepth','preferVelocity','isNonCollinear','viewMinI','viewMaxExI'])
      assert.equal(selector.functionRange(split[entry],helper).text,selector.functionRange(source,helper).text);
  }
  assert.doesNotMatch(split.tileNeighborMaxMain,/fn inView\(/);
  assert.doesNotMatch(split.tileNeighborMaxMain,/fn tileIntersectsView\(/);
});

test('output comparator rejects changed channels and missing bytes',()=>{
  const reference=Buffer.alloc(5120),candidate=Buffer.from(reference);
  requireExactTileOutput(reference,candidate,'all channels');
  for(const offset of [0,2,4,6,5119]){
    candidate[offset]=1;
    assert.throws(()=>requireExactTileOutput(reference,candidate,'mutation'));
    candidate[offset]=0;
  }
  assert.throws(()=>requireExactTileOutput(reference,candidate.subarray(8),'tail'));
});

test('harness retains production layout and stereo/edge cases with owned deadline',()=>{
  const code=readFileSync(new URL('../tools/post-tile-stages-gpu.mjs',import.meta.url),'utf8');
  for(const anchor of ["sampleType:'float'",'[0,0,255,320]','[255,0,512,320]',
    '[3,5,509,317]','[18,17,19,18]','layout:pipelineLayout',
    'deadlineMs:360000','finally{','resource.destroy()'])assert.ok(code.includes(anchor),anchor);
});
