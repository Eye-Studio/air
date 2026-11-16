import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {primaryNormalPrefixGpuFixture} from '../tools/primary-normal-prefix-gpu.mjs';
import {createPrimaryNormalPrefixConsumerSources} from '../tools/primary-normal-prefix-consumer-source.mjs';
import {summarizePrefixConsumerState,comparePrefixConsumerRoots} from '../tools/primary-normal-prefix-consumer-gpu.mjs';

const data=await primaryNormalPrefixGpuFixture(),h=await loadRayTransport('direct');
const selector=h.window.EngineWgslModuleSelector,options={bases:data.fixture.bases};
const sources=createPrimaryNormalPrefixConsumerSources(data.original,selector,options);
const fn=(source,name)=>selector.functionRange(source,name).text;
const driver=readFileSync(new URL('../tools/primary-normal-prefix-consumer-gpu.mjs',import.meta.url),'utf8');

test('original helpers/reference/root loop stay unchanged and raw virtual clone removes only terminal normalize',()=>{
  assert.equal(fn(sources.reference,'intersectGlobalReliefDistance'),fn(data.original,'intersectGlobalReliefDistance'));
  for(const name of ['globalReliefField','globalReliefTraceSample','proCameraRay','globalReliefLatLon']){
    assert.equal(fn(sources.root,name),fn(data.original,name));
    assert.equal(fn(sources.reference,name),fn(data.original,name));
  }
  assert.equal(fn(sources.gather,'prefixRawVirtual'),fn(data.original,'globalReliefDirection')
    .replace('globalReliefDirection','prefixRawVirtual')
    .replace('return normalize(up * (uGravityBodyRadius() + uCameraHeight()) + d);','return up * (uGravityBodyRadius() + uCameraHeight()) + d;'));
  assert.equal(fn(sources.root,'prefixRootMain').split('seedReliefRoot(').length,2);
  assert.match(fn(sources.root,'seedReliefRoot'),/let stepLimit = select\(GLOBAL_RELIEF_MAX_STEPS, 1024,/);
  assert.doesNotMatch(sources.root,/pointHeightAngleFinite|parentZeroLongitudeSource|pointPairParentElision:/);
});

test('admission independently reconstructs ray and requires exact tags, complete full policy and positive tolerance margin',()=>{
  const main=fn(sources.root,'prefixRootMain');
  for(const guard of ['bitcast<vec3u>(c.ro.xyz)==bitcast<vec3u>(ro)',
    'bitcast<vec3u>(c.rd.xyz)==bitcast<vec3u>(rd)',
    'bitcast<u32>(c.time.x)==bitcast<u32>(shell.x)',
    'ticket==vec4u(PREFIX_SOURCE,PREFIX_VIEW,i,PREFIX_COUNT)',
    'b.policy==vec4u(2u,0u,0u,0u)','b.state==vec4u(4u,31u,3u,0u)',
    'c.time.y>shell.x&&c.time.y<=shell.y','b.field.x<=b.field.y&&b.field.x>tolerance'])assert.ok(main.includes(guard));
  assert.ok(main.includes('max(0.05,max(abs(c.time.x),abs(c.time.y))*1.0e-6)'));
  assert.ok(main.includes('var minT=0.01'));
  assert.ok(main.includes('admitted=exactRay&&exactTicket&&complete&&validEnd&&positive'));
  assert.ok(main.includes('if(admitted){minT=c.time.y;}'));
  assert.ok(fn(sources.gather,'prefixGatherMain').includes('prefixCases[i]=PrefixCase96('));
  assert.ok(fn(sources.gather,'prefixGatherMain').includes('prefixTickets[i]=vec4u('));
});

test('malformed metadata/collisions/source drift reject before GPU',()=>{
  for(const change of [{bases:[]},{bases:[0,1,2,NaN]},{bases:[0,,2,3]},
    {count:18},{sourceTag:0},{viewTag:-1},{sourceTag:2**32}])
    assert.throws(()=>createPrimaryNormalPrefixConsumerSources(data.original,selector,{...options,...change}));
  assert.throws(()=>createPrimaryNormalPrefixConsumerSources(data.original+'\n// prefixRawVirtual',selector,options));
  assert.throws(()=>createPrimaryNormalPrefixConsumerSources(data.original.replace('return normalize(up * (uGravityBodyRadius() + uCameraHeight()) + d);','return up;'),selector,options));
  assert.throws(()=>createPrimaryNormalPrefixConsumerSources(data.original.replace('var tEnter = max(minT, shell.x);','var tEnter = minT;'),selector,options));
});

function pending(){
  const b=Buffer.alloc(19*112);
  for(let i=0;i<19;i++){b.writeFloatLE(-1,i*112+72);b.writeUInt32LE(7,i*112+88);b.writeUInt32LE(11,i*112+92);}
  return b;
}
test('pending is counted separately from miss; positive comparisons ignore intentional cursor/minT differences',()=>{
  const baseline=pending(),candidate=Buffer.from(baseline);
  assert.deepEqual(summarizePrefixConsumerState(baseline),{pending:19,hit:0,miss:0,invalid:0,admitted:0});
  candidate.writeFloatLE(100,12);candidate.writeFloatLE(200,64);candidate.writeUInt32LE(1,96);
  assert.deepEqual(comparePrefixConsumerRoots(baseline,candidate),{rootBitDifferences:0,statusDifferences:0,maxRootDelta:0});
  candidate.writeUInt32LE(2,80);assert.equal(summarizePrefixConsumerState(candidate).miss,1);
  candidate.writeFloatLE(10,72);assert.throws(()=>summarizePrefixConsumerState(candidate));
});

test('all real initialization is inside candidate timed schedule, controls are untimed and all 80 records retained',()=>{
  assert.ok(driver.includes("const stages=[['gather',ownGroup],['radial',actor],['point',actor],['parent',actor],['point',camera],['compose',actor],['root',ownGroup]]"));
  const benchmark=driver.slice(driver.indexOf('for(let sample=-12;sample<28;sample++)'),driver.indexOf('assert.equal(report.records.length,80)'));
  assert.doesNotMatch(benchmark,/poison\(|writeBuffer\(|clearBuffer\(/);
  assert.ok(benchmark.includes("name==='candidate'?stages:[['root',ownGroup]]"));
  assert.ok(driver.includes('beginningOfPassWriteIndex:0'));
  assert.ok(driver.includes('endOfPassWriteIndex:1'));
  assert.ok(driver.includes("adapter.features.has('timestamp-query')"));
  for(const name of ['missing-camera','missing-gather','stale-source','stale-view','force-unknown'])assert.ok(driver.includes(`'${name}'`));
  assert.ok(driver.includes('Force-UNKNOWN starts from valid current tickets and admitting bounds'));
  assert.ok(driver.includes('result.subarray(i*BYTES,i*BYTES+96),baseline.subarray(i*BYTES,i*BYTES+96)'));
  assert.ok(driver.includes('report.cost=summarizeNormalPrefixConsumerCost(report.records)'));
  assert.ok(driver.includes('deadlineMs:300000'));
  assert.ok(driver.includes('await device.queue.onSubmittedWorkDone()'));
});

test('Naga validates all actual entries without executing GPU work',t=>{
  const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('Existing Naga validator unavailable');return;}
  for(const [name,source]of Object.entries({...data.sources,...sources})){
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(result.error);assert.equal(result.status,0,name+': '+result.stderr+result.stdout);
  }
});
