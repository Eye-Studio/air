import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildAtmosphereBoundedCooperativeStage as build} from '../tools/helpers/atmosphere-bounded-cooperative-stage.mjs';
const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;

test('optional query counts have one writer per valid pixel and no atomics',()=>{
  const result=build(source,{selector,counts:true});
  assert.ok(result.source.includes('@group(2) @binding(0) var<storage, read_write> qaBcQueryCounts: array<u32>'));
  assert.ok(result.source.includes('queries+=qaBcRequested[local.y*12u+i]'));
  assert.ok(result.source.includes('qaBcQueryCounts[index]=queries'));
  assert.throws(()=>build(source,{selector,counts:1}),/Boolean/);
});

test('actual pinned source builds 64-lane stage without additional resources',()=>{
  const built=build(source,{selector});assert.deepEqual(built.workgroupSize,[16,4,1]);
  assert.equal(built.dispatch,'ceil(width/4),height,1');
  assert.doesNotMatch(built.source,/@group\(2\)/);
  assert.doesNotMatch(built.source,/qaRequestGather/);
  assert.ok(selector.functionRange(built.source,built.entryPoint));
  assert.throws(()=>build(source+'\n',{selector}),/pin mismatch/);
});

test('preparation keeps unoccluded upper and budget expression, strips only false trace block',()=>{
  const {source:code}=build(source,{selector}),prepare=selector.functionRange(code,'qaBcPrepare').text;
  const core=selector.functionRange(source,'integrateAtmosphereSegmentBounded').text;
  const start=core.indexOf('  let unoccludedUpper ='),end=core.indexOf('  for (var i =');
  assert.ok(prepare.includes(core.slice(start,end)));
  assert.doesNotMatch(prepare,/intersectGravityBody\(/);
  assert.equal(selector.functionRange(code,'integrateAtmosphereSegmentUnoccluded').text,
    selector.functionRange(source,'integrateAtmosphereSegmentUnoccluded').text);
  for(const name of ['intersectGravityBody','intersectGlobalReliefDistance','opticalDepthToSunUnoccluded'])
    assert.equal(selector.functionRange(code,name).text,selector.functionRange(source,name).text,name);
});

test('sample, potential and ordered integer admission retain original association',()=>{
  const {source:code,entryPoint}=build(source,{selector}),main=selector.functionRange(code,entryPoint).text;
  const core=selector.functionRange(source,'integrateAtmosphereSegmentBounded').text;
  const sample=core.slice(core.indexOf('    let fi ='),core.indexOf('      let potential ='));
  assert.ok(main.includes(sample));
  const budget=core.slice(core.indexOf('      var visible = false;'),core.indexOf('      if (!visible) {'));
  assert.ok(main.includes(budget));
  assert.ok(main.includes('let potential = transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);'));
  assert.match(main,/scatter = scatter \+ potential;/);
  assert.match(main,/!\(intersectGravityBody\(samplePos \+ sunUp \* SURFACE_RAY_BIAS, sunDir\) > 0.0\)/);
  assert.equal((main.match(/intersectGravityBody\(/g)||[]).length,1);
});

test('four barriers are unconditional and all slots initialize even for invalid pixels',()=>{
  const {source:code,entryPoint}=build(source,{selector});
  const main=selector.functionRange(code,entryPoint).text;
  assert.equal((main.match(/workgroupBarrier\(\)/g)||[]).length,4);
  assert.doesNotMatch(main,/\breturn\b/);
  let depth=0;const masked=selector.maskStageComments(main);
  for(let i=0;i<masked.length;i++){
    if(masked.startsWith('workgroupBarrier(',i))assert.equal(depth,1);
    if(masked[i]==='{')depth++;if(masked[i]==='}')depth--;
  }
  assert.ok(main.indexOf('qaBcRequested[slot]=0u')<main.indexOf('workgroupBarrier()'));
  assert.match(main,/AtmosphereTransport\(scatter,qaBcTransmission\[local.y\]\)/);
  assert.doesNotMatch(main,/let alpha =|\.a\)/);
});

test('final compose preserves complete canonical cloud and glow tail',()=>{
  const {source:code}=build(source,{selector});
  const compose=selector.functionRange(code,'qaBcCompose').text;
  const original=selector.functionRange(source,'applyProEffectsAtmos').text;
  assert.ok(compose.includes(original.slice(original.indexOf('    color = color * atmosphereLayer.transmission'))));
  assert.match(code,/textureLoad\(fxTemp,pixel\)/);
});

test('F32 sequencing control: independent query results do not change admission or scatter order',()=>{
  const f=Math.fround;let seed=913;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let trial=0;trial<100;trial++){
    const optics=Array.from({length:12},()=>({t:f(.8+random()*.2),s:f(random()*1e-5),sun:f(random()),eligible:random()>.2,
      hit:random()>.5?-1:12.5}));
    const initial=10000+trial*1000,irr=f(2.7);
    const run=split=>{
      let transmission=f(1),scatter=f(0),budget=initial;const cached=[],queries=[];
      for(let i=0;i<12;i++){
        const o=optics[i];let visible=false,potential=f(0);
        if(o.eligible){potential=f(f(f(transmission*o.sun)*o.s)*irr);
          if(potential>=0&&potential<=f(budget/4294967296)){
            const charge=(Math.ceil(f(potential*4294967296))+1)>>>0;
            if(charge<=budget){budget-=charge;visible=true;}
          }
          if(!visible){queries.push(i);if(!split)visible=!(o.hit>0);}
          if(!split&&visible)scatter=f(scatter+potential);
        }
        cached.push({potential,visible,query:o.eligible&&!visible});transmission=f(transmission*o.t);
      }
      if(split)for(let i=0;i<12;i++){
        const c=cached[i];if(c.visible||(c.query&&!(optics[i].hit>0)))scatter=f(scatter+c.potential);
      }
      return {transmission,scatter,budget,queries};
    };
    assert.deepEqual(run(true),run(false));
  }
});
