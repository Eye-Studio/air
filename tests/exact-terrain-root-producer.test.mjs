import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {conformingDepthRootWitnessFixture} from '../tools/conforming-depth-root-witness-gpu.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {createExactTerrainRootProducer,validateExactTerrainLedger} from '../shaders/webgpu/exact-terrain-root-producer.mjs';

const data=await conformingDepthRootWitnessFixture(),h=await loadRayTransport('direct');
vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
const c=h.window.EngineWebGPUProPipelines.getProResourceContracts();
const p=createExactTerrainRootProducer(data.source,h.window.EngineWgslModuleSelector,
  [{entries:c.sceneLayout},{entries:c.layouts.primary},{entries:[]}]);

test('cold producer uses canonical seed once and explicit pending-only bounded continuation',()=>{
  assert.match(p.seed.code,/let state=seedReliefRoot\(ro,rd,0.01,1.0e12/);
  assert.match(p.seed.code,/index>=arrayLength\(&exactTerrainQueue\)/);
  assert.match(p.advance.code,/record.root.control.x!=0u/);
  assert.match(p.advance.code,/advanceReliefRoot\(record.root,1024u/);
  assert.match(p.advance.code,/atomicSub\(&exactTerrainLedger.pending,1u\)/);
  assert.match(p.advance.code,/bitcast<vec3u>\(rd\)/);
  assert.doesNotMatch(p.seed.code,/traceScene\(|storePrimaryHit\(/);
  assert.equal(p.abi.recordBytes,112);assert.equal(p.abi.ledgerBytes,32);
});
test('readiness requires all initialized and completed, with exact identity and no lost overflow or pending',()=>{
  const target={count:100,epoch:7,view:1},good=new Uint32Array([100,100,0,0,0,12,7,1]);
  assert.equal(validateExactTerrainLedger(good,target).ready,true);
  for(const [i,value]of [[0,99],[1,99],[2,1],[3,1],[4,1],[5,101],[6,8],[7,2]]){
    const bad=good.slice();bad[i]=value;assert.equal(validateExactTerrainLedger(bad,target).ready,false);
  }
  assert.throws(()=>validateExactTerrainLedger(new Uint32Array(7),target));
  assert.throws(()=>validateExactTerrainLedger(good,{...target,epoch:0}));
});
test('Naga validates both actual-source cold stages without GPU execution',t=>{
  const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('Existing Naga unavailable');return;}
  for(const stage of [p.seed,p.advance]){
    const r=spawnSync(validator,[],{input:stage.code,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  }
});
