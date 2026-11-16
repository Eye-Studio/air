import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';

const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,
  orbitalGeometry:false,lineLighting:true,cloudTransport:false};
const create=(extra={},queryDispatch='lanes')=>h.window.EngineDirectShadowQueryBuilder
  .createShadowQueryDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,{...params,...extra}),{queryDispatch});
const graph=create(),fused=fuseDirectShadowQueryPhases(graph,selector);
const fn=(g,f,name='directMain')=>selector.functionRange(g.files[f],name).text;
const query='direct-shadow-query.wgsl';
const freeze=x=>{if(x&&typeof x==='object'){Object.freeze(x);Object.values(x).forEach(freeze);}return x;};

test('Naga validates fused query modules without executing GPU work',t=>{
  const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('WGSL validator unavailable');return;}
  for(const extra of [{},{lineLighting:false},{globalRelief:false},{worldGeometry:false,globalRelief:false},
    {orbitalGeometry:true},{maxSpheres:8},{proPrimarySkyMiss:true}]){
    const code=fuseDirectShadowQueryPhases(create(extra),selector).files[query];
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
  }
});

test('legacy E1/E9 graphs retain 240B ABI and only replace three local phases with one Z5 stage',()=>{
  for(const lineLighting of [false,true]){
    const original=create({lineLighting}),result=fuseDirectShadowQueryPhases(original,selector);
    const E=lineLighting?9:1;
    assert.equal(result.manifest.bytesPerPixel,240);
    assert.deepEqual(result.manifest.layouts,structuredClone(original.manifest.layouts));
    assert.deepEqual(result.manifest.shadowQueries,structuredClone(original.manifest.shadowQueries));
    assert.deepEqual(result.manifest.tileABI,structuredClone(original.manifest.tileABI));
    assert.equal(Object.keys(result.files).length,8);
    assert.equal(result.manifest.stageCatalog.length,8);
    assert.equal(new Set(result.manifest.stageCatalog.map(s=>s.id)).size,8);
    assert.deepEqual(result.manifest.executionStageIds,['directPrepare',...Array.from({length:E},()=>
      ['directShadowPrepare','directShadowQuery','directShadowReduce']).flat(),
    'directLighting','directSolarVisibility','directSolarLighting','directCompose']);
    assert.deepEqual(result.manifest.stageCatalog.map(s=>s.file),Object.keys(result.files));
    assert.equal(result.manifest.stageCatalog.find(s=>s.id==='directShadowQuery').workgroupsZ,5);
    for(const [file,source] of Object.entries(original.files)){
      if(file==='direct-shadow-body.wgsl'||file==='direct-shadow-character.wgsl')continue;
      assert.equal(result.files[file],source,file);
    }
    assert.deepEqual(result.manifest.memoryExamples,structuredClone(original.manifest.memoryExamples));
  }
});

test('exact guards, query formulas, roots and shared character helpers remain canonical',()=>{
  const main=fn(fused,query),body=fn(graph,'direct-shadow-body.wgsl'),character=fn(graph,'direct-shadow-character.wgsl');
  assert.equal(main.slice(0,main.indexOf('  var state = sample.state;')),
    body.slice(0,body.indexOf('  if (sample.state != 2u)')));
  assert.match(main,/for \(var phase = 0u; phase < 3u; phase\+\+\)/);
  assert.equal(main.split('intersectGravityBody(sample.origin, sample.direction)').length,2);
  assert.equal(main.split('characterShadowBlocked(sample.origin, sample.direction, sample.distance - 0.02)').length,2);
  assert.equal(main.split('samples[lane].state = state;').length,2);
  assert.match(main,/if \(state != 2u && state != 3u\) \{ return; \}/);
  assert.ok(main.includes(body.slice(body.indexOf('  let distance ='),body.indexOf('  directStageRecords[recordIndex].samples[lane].state'))
    .replace('  var state =','  state =')));
  assert.ok(main.includes(character.slice(character.indexOf('  var state ='),character.indexOf('  directStageRecords[recordIndex].samples[lane].state'))
    .replace('  var state =','  state =')));
  for(const f of ['direct-shadow-body.wgsl','direct-shadow-character.wgsl'])
    for(const match of graph.files[f].matchAll(/\bfn\s+(\w+)\s*\(/g))if(match[1]!=='directMain')
      assert.equal(fn(fused,query,match[1]),fn(graph,f,match[1]),match[1]);
});

// Independent serial oracle: explicit body, character, body dispatches. Query
// stand-ins check state/order and numeric threshold control flow, not GPU math.
function serial({emitter,state,distance,bodyDistance,characterBlocked}){
  const calls=[];
  const body=()=>{if(state!==2)return;calls.push('body');
    state=bodyDistance>.015&&bodyDistance<distance-.02?1:emitter===0?4:3;};
  const character=()=>{if(state!==3)return;calls.push('character');state=characterBlocked?1:emitter===0?2:4;};
  body();character();body();return {state,calls};
}
function executableLoop(){
  const main=fn(fused,query),start=main.indexOf('  var state = sample.state;');
  const body=main.slice(start,-1).replace(/\b(\d+)u\b/g,'$1');
  return new Function('sample','directStageRecords','recordIndex','lane','intersectGravityBody','characterShadowBlocked','select',
    body+'\nreturn state;');
}
test('actual generated phase loop matches independent serial state machine including malformed states and boundaries',()=>{
  const run=executableLoop();let count=0;
  for(const emitter of [0,1,8,9])for(const state of [0,1,2,3,4,5,0xffffffff])
    for(const distance of [.039,.04,.041,1,10])
      for(const bodyDistance of [-1,0,.015,.0150001,distance-.02,distance-.0200001,distance])
        for(const characterBlocked of [false,true]){
          const calls=[],sample={state,distance,origin:[1,2,3],direction:[0,0,1]};
          const records=[{emitter,samples:[{state}]}];
          run(sample,records,0,0,(origin,direction)=>{
            assert.equal(origin,sample.origin);assert.equal(direction,sample.direction);calls.push('body');return bodyDistance;
          },(origin,direction,maxDistance)=>{
            assert.equal(origin,sample.origin);assert.equal(direction,sample.direction);
            assert.equal(maxDistance,distance-.02);calls.push('character');return characterBlocked;
          },(a,b,condition)=>condition?b:a);
          assert.deepEqual({state:records[0].samples[0].state,calls},serial({emitter,state,distance,bodyDistance,characterBlocked}));count++;
        }
  assert.equal(count,1960);
});

test('source transform accepts current geometry/source variants and never mutates frozen graphs',()=>{
  const input=freeze(structuredClone(graph)),before=JSON.stringify(input);
  fuseDirectShadowQueryPhases(input,selector);assert.equal(JSON.stringify(input),before);
  for(const extra of [{worldGeometry:false,globalRelief:false},{orbitalGeometry:true},
    {proPrimarySkyMiss:true},{pruneStageFunctions:false},{maxSpheres:8}]){
    const original=create(extra),result=fuseDirectShadowQueryPhases(original,selector);
    assert.equal(fn(result,query,'characterShadowBlocked'),fn(original,'direct-shadow-character.wgsl','characterShadowBlocked'));
  }
});

test('unsupported schedules/layouts/dispatch and canonical source drift fail closed',()=>{
  assert.throws(()=>fuseDirectShadowQueryPhases(graph));
  assert.throws(()=>fuseDirectShadowQueryPhases(fused,selector));
  assert.throws(()=>fuseDirectShadowQueryPhases(create({},'pixel'),selector));
  for(const mutate of [g=>{g.manifest.bytesPerPixel=464;},g=>{g.manifest.bytesPerPixel=480;g.manifest.recordsPerPixel=2;},
    g=>{g.manifest.primaryWater=true;},g=>{g.manifest.executionStageIds.reverse();},
    g=>{g.manifest.stageCatalog[2].workgroupsZ=1;},
    g=>{g.files['direct-shadow-body.wgsl']=g.files['direct-shadow-body.wgsl'].replace('distance > 0.015','distance > 0.016');},
    g=>{g.files['direct-shadow-character.wgsl']=g.files['direct-shadow-character.wgsl'].replace('select(4u, 2u','select(2u, 4u');},
    g=>{g.files['direct-shadow-character.wgsl']+='\nstruct UnexpectedPhaseGlobal { x:f32, }';},
    g=>{const file='direct-shadow-character.wgsl',old=fn(g,file,'uResolution');
      g.files[file]=g.files[file].replace(old,old.replace('{','{\n // altered shared helper\n'));},
    g=>{g.files['direct-shadow-reduce.wgsl']=g.files['direct-shadow-reduce.wgsl'].replace('count > 5u','count > 4u');}]){
      const broken=structuredClone(graph);mutate(broken);assert.throws(()=>fuseDirectShadowQueryPhases(broken,selector));
  }
});
