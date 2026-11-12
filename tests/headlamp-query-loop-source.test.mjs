import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildHeadlampQueryLoopSource as build} from '../shaders/webgpu/headlamp-query-loop-source.mjs';

const loaded=await loadRayTransport('direct');
const w=loaded.window,range=w.EngineWgslModuleSelector.functionRange;
const original=w.EngineShaderChunks.webgpuRay.createRayShadowLocalWGSL();
const candidate=build(original,range);

test('actual Direct/Specular dry/wet assembly changes only the headlamp function',()=>{
  for(const kind of ['Direct','Specular'])for(const primaryWater of [false,true]){
    const graph=w.EngineRayPassManifest['build'+kind+'TransportWGSL'](w.EngineRayPassManifest.createRuntimeRaySourceProvider(loaded.ray),
      {maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:true,primaryWater,cloudTransport:false});
    const source=graph.files[kind.toLowerCase()+'-lighting.wgsl'];
    const result=build(source,range),before=range(source,'headlampShadow'),after=range(result,'headlampShadow');
    assert.equal(result.slice(0,after.start)+before.text+result.slice(after.end),source);
    assert.equal(range(result,'headlampShadowBlocked').text,range(source,'headlampShadowBlocked').text);
    for(const callee of ['characterShadowBlocked','intersectGravityBody'])
      assert.equal((after.text.match(new RegExp('\\b'+callee+'\\(', 'g'))||[]).length,1);
    assert.ok(!after.text.includes('headlampShadowBlocked('));
    const pruned=w.EngineWgslModuleSelector.selectStageModuleSource(result,graph.manifest.entryPoint);
    assert.ok(!pruned.includes('fn headlampShadowBlocked('));
  }
});

test('original sample arithmetic, analytic order, thresholds and helper API remain exact',()=>{
  const before=range(original,'headlampShadow').text,after=range(candidate,'headlampShadow').text;
  const samples=before.slice(before.indexOf('      let ds ='),before.indexOf('      if (!headlampShadowBlocked'));
  assert.ok(after.includes(samples));
  assert.equal((after.match(/diskBasis\(/g)||[]).length,1);
  assert.ok(after.includes('u.flags0.z < 0.5'));
  assert.ok(after.includes('u.flags0.z < 2.5'));
  assert.ok(after.indexOf('headlampSphereVisibilityAnalytic(')<after.indexOf('headlampBoxVisibilityAnalytic('));
  assert.ok(after.indexOf('headlampBoxVisibilityAnalytic(')<after.indexOf('characterShadowBlocked('));
  assert.ok(after.includes('visibility = visibility + 1.0;'));
});

// Execute scalar stand-ins for vector operations over the actual WGSL bodies.
// This checks query ordering/short circuits, NOT vector F32/GPU equivalence.
function execute(source,method,{blocker=-1,at=0,enabled=1,distance=10,analytic=.6,skipBox=false}={}){
  const trace=[];let query=-1;
  trace.push=(...items)=>{if(trace.length+items.length>1000)throw Error('Scalar trace budget exceeded');return Array.prototype.push.apply(trace,items);};
  // WGSL variables are block-scoped. Project both disk components to the
  // scalar stand-in explicitly, rather than silently producing undefined/NaN.
  const body=name=>{const t=range(source,name).text;return t.slice(t.indexOf('{')+1,-1)
    .replace(/\bvar\b/g,'let').replace(/\bd\.[xy]\b/g,'d');};
  const functions={length:Math.abs,normalize:x=>Math.sign(x),sqrt:Math.sqrt,max:Math.max,
    clamp:(x,a,b)=>Math.min(b,Math.max(a,x)),f32:Math.fround,vec3f:x=>x,
    uHeadlampRadius:()=>.1,shadowRayOrigin:(_p,_n,d)=>d*.001,
    diskBasis:()=>[.7,.3],diskSample:i=>[.1,.3,.6,.9][i],
    sphereCount:()=>1,boxCount:()=>1,
    intersectSphere:(ro,rd)=>{query++;trace.push(['sphere',ro,rd]);return blocker===0&&query===at?1:-1;},
    intersectBox:(ro,rd)=>{trace.push(['box',ro,rd]);return {t:blocker===1&&query===at?1:-1};},
    characterShadowBlocked:(ro,rd,max)=>{if(method>=2.5||Number.isNaN(method))query++;trace.push(['character',ro,rd,max]);return blocker===2&&query===at;},
    intersectGravityBody:(ro,rd)=>{trace.push(['gravity',ro,rd]);return blocker===3&&query===at?1:-1;},
    headlampSphereVisibilityAnalytic:()=>{trace.push(['analyticSphere']);return analytic;},
    headlampBoxVisibilityAnalytic:()=>{trace.push(['analyticBox']);return .7;}};
  const args=['u','spheres','boxes',...Object.keys(functions)];
  const values=[{flags0:{y:enabled,z:method},playerLightPosIntensity:{xyz:distance}},
    [{centerRadius:{xyz:0,w:1}}],[{axisZReflectivity:{w:skipBox?-1:0}}],...Object.values(functions)];
  const blocked=new Function('ro','lightDir','distToLight',...args,body('headlampShadowBlocked'));
  const fn=new Function('pos','normal',...args,'headlampShadowBlocked',body('headlampShadow'));
  const result=fn(0,1,...values,(...v)=>blocked(...v,...values));
  return {result,trace:Array.from(trace)};
}

test('actual bodies preserve hard/sampled/analytic query traces and results (scalar control only)',()=>{
  for(const method of [-1,0,.4999999701976776,.5,1,1.5,2,2.499999761581421,2.5,2.500000238418579,3,NaN])
    for(const blocker of [-1,0,1,2,3])for(let at=0;at<4;at++)
      for(const skipBox of [false,true])
        assert.deepEqual(execute(candidate,method,{blocker,at,skipBox}),execute(original,method,{blocker,at,skipBox}));
  for(const options of [{enabled:0},{distance:.01},{analytic:0},{analytic:NaN}])
    for(const method of [0,2,2.5,3])assert.deepEqual(execute(candidate,method,options),execute(original,method,options));
});

test('pins, unique real declarations, names, ranges and reapplication fail closed',()=>{
  assert.throws(()=>build(candidate,range));
  for(const name of ['headlampShadow','headlampShadowBlocked']){
    const r=range(original,name);
    assert.throws(()=>build(original+'\n'+r.text,range));
    assert.throws(()=>build(original.replace(r.text,r.text.replace('0.015','0.016')),range));
    assert.throws(()=>build(original.replace(r.text,''),range));
  }
  assert.throws(()=>build(original+'\nvar headlampQueryCollision:f32;',range));
  assert.throws(()=>build(original,()=>({start:0,end:1,text:'x'})));
  assert.throws(()=>build(original+'\n/* unclosed',range));
  assert.throws(()=>build(null,range));
  const comment='/* nested /* fn headlampShadow() {} */ '+range(original,'headlampShadowBlocked').text+' */\n';
  assert.equal(build(comment+original,range),comment+candidate);
});
