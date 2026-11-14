import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
const scope=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),scope);
const masked=scope.window.EngineWgslModuleSelector.maskStageComments(source);
function objectAt(start){
  assert.equal(masked[start],'{');let depth=0;
  for(let i=start;i<masked.length;i++){
    if(masked[i]==='{')depth++;
    else if(masked[i]==='}'&&--depth===0)return source.slice(start,i+1);
  }
  assert.fail('Unclosed source-build parameter object');
}
function parameters(pattern){
  return [...masked.matchAll(pattern)].map(match=>objectAt(match.index+match[0].lastIndexOf('{')));
}
function evaluate(text,lineLightGeometry){
  // Evaluate actual extracted parameter objects, not a duplicate option mapping.
  const values={lineLightGeometry,lineLighting:true,bank:{cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'}};
  const bindings=new Proxy(values,{has:()=>true,get:(target,key)=>key===Symbol.unscopables?undefined:key in target?target[key]:true});
  return new Function('bindings',`with(bindings){return (${text});}`)(bindings);
}

test('strict option defaults true and rejects malformed values before source creation',()=>{
  const declaration=source.match(/const \{ lineLightGeometry = true \} = options;/)?.[0];
  const guard=source.match(/if\(typeof lineLightGeometry!==\s*'boolean'\)throw TypeError\('lineLightGeometry must be boolean'\);/)?.[0];
  assert.ok(declaration&&guard);
  const resolve=new Function('options',`${declaration}${guard}return lineLightGeometry;`);
  assert.equal(resolve({}),true);assert.equal(resolve({lineLightGeometry:undefined}),true);
  for(const value of [true,false])assert.equal(resolve({lineLightGeometry:value}),value);
  for(const value of [null,0,1,'false',{},[]])assert.throws(()=>resolve({lineLightGeometry:value}),/boolean/);
  assert.ok(source.indexOf(guard)<source.indexOf('const ray = createRuntimeRaySourceProvider'));
});

test('every direct pass builder path forwards the exact capability',()=>{
  const calls=parameters(/\bbuildRayPassWGSL\s*\(\s*ray\s*,\s*(?:'[^']+'|[A-Za-z_]\w*)\s*,\s*\{/g);
  assert.equal(calls.length,5,'Audit all core/aerial/indirect continuation/sky builder calls');
  assert.equal([...masked.matchAll(/\bbuildRayPassWGSL\s*\(/g)].length,calls.length,'No unreviewed parameter path');
  for(const text of calls)for(const value of [true,false]){
    const actual=evaluate(text,value);assert.equal(actual.lineLightGeometry,value);assert.equal(actual.lineLighting,true);
  }
});

test('shared transport graph forwards to all four transport families',()=>{
  const calls=parameters(/transports\[id\]\.build\(ray,\s*\{/g);assert.equal(calls.length,1);
  assert.equal([...masked.matchAll(/\.build\s*\(\s*ray\s*,/g)].length,1,'No bypass transport builder');
  for(const id of ['direct','glass','specular','glossy'])
    assert.match(masked,new RegExp(`${id}: \\{ stages: [^,]+, build: build[A-Za-z]+TransportWGSL`));
  for(const value of [true,false])assert.equal(evaluate(calls[0],value).lineLightGeometry,value);
});

test('optical callback receives capability while preserving explicit dry Lab policy',()=>{
  const calls=parameters(/params:\s*\{\s*maxSpheres\s*,/g);assert.equal(calls.length,1);
  assert.match(masked,/EngineOpticalView\.create\(/);
  for(const value of [true,false]){
    const actual=evaluate(calls[0],value);
    assert.equal(actual.lineLightGeometry,value);assert.equal(actual.lineLighting,true);
    assert.equal(actual.worldGeometry,false);assert.equal(actual.primaryWater,false);assert.equal(actual.cloudTransport,false);
  }
});
