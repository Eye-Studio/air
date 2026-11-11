import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildLocalVisibilityLoopSource} from '../shaders/webgpu/local-visibility-loop-source.mjs';

const context={window:{}};
for(const file of ['wgsl-module-selector.js','ray-line-lights.js'])
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),context);
const range=context.window.EngineWgslModuleSelector.functionRange;
const original=context.window.EngineShaderChunks.webgpuRay.createRayLineLightShadingWGSL();
const candidate=buildLocalVisibilityLoopSource(original,range);
const names=['characterLineLightVisibilityAnalytic','lineLightIrradiance'];
const calls=(source,name,callee)=>(range(source,name).text.match(new RegExp('\\b'+callee+'\\(', 'g'))??[]).length;

test('only two shared visibility functions change; samples/primitive helpers and method thresholds remain intact',()=>{
  assert.equal(calls(original,names[0],'characterBlocksLineLight'),5);
  assert.equal(calls(candidate,names[0],'characterBlocksLineLight'),1);
  assert.equal(calls(original,names[1],'lineLightSampleVisibility'),4);
  assert.equal(calls(candidate,names[1],'lineLightSampleVisibility'),1);
  let restored=candidate;
  for(const name of names){const r=range(restored,name);restored=restored.slice(0,r.start)+range(original,name).text+restored.slice(r.end);}
  assert.equal(restored,original);
  assert.ok(candidate.includes('u.flags0.z > 2.5'));
});

// Scalar-component execution of the actual rewritten bodies checks sample
// ordering/branch semantics only. It is not a vector/F32/WGSL compiler oracle.
function body(source,name){
  const text=range(source,name).text;
  return text.slice(text.indexOf('{')+1,-1)
    .replace(/array<vec3f,\s*\d+>\(([^)]*)\)/g,'[$1]')
    .replaceAll('vec3f(0.0)','0');
}
function analytic(source,values){
  const trace=[];let index=0;
  const fn=new Function('pos','normal','a','b','characterBlocksLineLight',body(source,names[0]));
  const result=fn(0,1,10,30,(_p,_n,x)=>{trace.push(x);return values[index++];});
  return {trace,result};
}
function irradiance(source,method,values,{enabled=1,shadows=1,sphere=1,box=1,character=1}={}){
  const trace=[];let index=0;
  const functions={length:Math.abs,dot:(a,b)=>a*b,max:Math.max,min:Math.min,sqrt:Math.sqrt,atan:Math.atan,
    select:(a,b,c)=>c?b:a,closestPointOnLineSegment:()=>15,
    sphereLineLightVisibilityAnalytic:()=>{trace.push('sphere');return sphere;},
    boxLineLightVisibilityAnalytic:()=>{trace.push('box');return box;},
    characterLineLightVisibilityAnalytic:()=>{trace.push('character');return character;},
    lineLightSampleVisibility:(_p,_n,x)=>{trace.push(x);return values[index++];}};
  const fn=new Function('pos','normal','a','b','lampCol','physicalRadius','allowShadows','u',...Object.keys(functions),body(source,names[1]));
  return {result:fn(0,1,10,30,1,.15,enabled,{flags0:{y:shadows,z:method}},...Object.values(functions)),trace};
}

test('all 32 character occlusion combinations preserve sample positions, call count and accumulation',()=>{
  for(let mask=0;mask<32;mask++){
    const values=Array.from({length:5},(_,i)=>(mask>>i)&1);
    assert.deepEqual(analytic(candidate,values),analytic(original,values));
  }
  assert.deepEqual(analytic(candidate,[1,1,1,1,1]).trace,[11,15,20,25,29]);
});

test('hard/sampled/analytic line paths retain exact boundary and short-circuit semantics',()=>{
  for(const method of [-1,0,.4999999701976776,.5,1,1.5,1.5000001192092896,2,2.5,2.500000238418579,3])
    for(let mask=0;mask<8;mask++){
      const values=Array.from({length:3},(_,i)=>(mask>>i)&1);
      assert.deepEqual(irradiance(candidate,method,values),irradiance(original,method,values));
    }
  assert.deepEqual(irradiance(candidate,2.5,[1,1,1]).trace,[13.6,20,26.4]);
  assert.deepEqual(irradiance(candidate,1.5,[1]).trace,[15]);
  for(const settings of [{enabled:0},{shadows:0},{sphere:0},{box:0},{character:0}])
    assert.deepEqual(irradiance(candidate,3,[1,1,1],settings),irradiance(original,3,[1,1,1],settings));
});

test('drift, duplicate declarations, collisions, forged ranges and repeat application reject',()=>{
  assert.throws(()=>buildLocalVisibilityLoopSource(candidate,range));
  assert.throws(()=>buildLocalVisibilityLoopSource(original.replace('let t0 = 0.05','let t0 = 0.06'),range));
  assert.throws(()=>buildLocalVisibilityLoopSource(original+'\n'+range(original,names[0]).text,range));
  assert.throws(()=>buildLocalVisibilityLoopSource(original+'\nvar localVisibilityCollision:f32;',range));
  assert.throws(()=>buildLocalVisibilityLoopSource(original,()=>({start:0,end:1,text:'x'})));
  assert.throws(()=>buildLocalVisibilityLoopSource(original+'\n/* unclosed',range));
  const decoy='/* '+range(original,names[0]).text+' */\n';
  assert.equal(buildLocalVisibilityLoopSource(decoy+original,range),decoy+candidate);
});
