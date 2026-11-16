import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {addPointPairV3FastPath} from '../shaders/webgpu/point-pair-v3-fast-path.mjs';
import {specializeSinglePointReliefSource} from '../shaders/webgpu/single-point-relief-source.mjs';
import {fuseSinglePointTraceSample} from '../shaders/webgpu/point-sample-fusion.mjs';

const h = await loadRayTransport('specular');
const selector = h.window.EngineWgslModuleSelector;
const range = selector.functionRange;
const params = {maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,
  cloudTransport:false,lineLighting:true,orbitalGeometry:false,proPrimarySkyMiss:true,
  reliefDirectionalBounds:true,solarParentDirectionalBounds:true,
  reliefSourceCapability:'point-pair-v3-v4',pointSampleFusion:false,globalSupportStep:false};
const graph = h.manifest.buildSpecularTransportWGSL(h.ray,params);
const source = graph.files['specular-lighting.wgsl'];
const candidate = addPointPairV3FastPath(source,selector);
const names = {
  globalReliefTraceSample:'pointPairV3TraceSample', globalReliefField:'pointPairV3Field',
  pointFusionDistance:'pointPairV3Distance', pointFusionField:'pointPairV3FusionField',
  pointFusionLocalTrace:'pointPairV3LocalTrace',
};

test('v3 helpers equal independently generated existing single-v3 fusion exactly',()=>{
  const single = specializeSinglePointReliefSource(h.ray.createGlobalReliefWGSL(),range);
  const fused = fuseSinglePointTraceSample(single,range);
  for (const [from,to] of Object.entries(names)) {
    let expected = range(fused,from).text;
    for (const [a,b] of Object.entries(names)) expected=expected.replace(new RegExp(`\\b${a}(?=\\s*\\()`, 'g'),b);
    assert.equal(range(candidate,to).text,expected,to);
  }
  const wrapper = range(candidate,'globalReliefTraceSample').text;
  assert.equal(wrapper,`fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {
  if (globalRelief[0] == 3.0) {
    return pointPairV3TraceSample(pos, rd, tangentSpeed);
  }
  return pointPairV4TraceSample(pos, rd, tangentSpeed);
}`);
});

test('v4 fallback and every original dependency/root remain byte-identical',()=>{
  assert.equal(range(candidate,'pointPairV4TraceSample').text.replace('fn pointPairV4TraceSample(',
    'fn globalReliefTraceSample('),range(source,'globalReliefTraceSample').text);
  for (const match of source.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (match[1] !== 'globalReliefTraceSample')
      assert.equal(range(candidate,match[1]).text,range(source,match[1]).text,match[1]);
  }
  assert.match(range(candidate,'globalReliefField').text,/height \+= \(camera.x - parentHeight\) \* camera.y \* globalReliefPointActorMask\(pos\)/);
  assert.match(range(candidate,'globalReliefHeaderOk').text,/version != 3.0 && version != 4.0/);
  const wrapper=range(candidate,'globalReliefTraceSample').text;
  const original=range(source,'globalReliefTraceSample').text;
  const restored=candidate.slice('// pointPairV3FastPath:exact-single-fusion\n'.length,
    candidate.indexOf('\nfn pointPairV4TraceSample(')).replace(wrapper,original);
  assert.equal(restored,source);
});

test('dispatch predicate routes only exact runtime v3; malformed/NaN/non-v3 retain fallback',()=>{
  const guard=range(candidate,'globalReliefTraceSample').text.match(/if \(globalRelief\[0\] (==) (3\.0)\)/);
  assert.ok(guard);
  for (const version of [NaN,Infinity,-Infinity,0,1,2,3,4,3.000000238418579,2.999999761581421]) {
    const selected=version===Number(guard[2]) ? 'v3' : 'fallback';
    assert.equal(selected,version===3 ? 'v3' : 'fallback');
  }
  // Fusion changes no root sampling positions, iteration budgets or step bounds.
  assert.equal(range(candidate,'intersectGlobalReliefDistance').text,
    range(source,'intersectGlobalReliefDistance').text);
  assert.doesNotMatch(range(candidate,'pointPairV3TraceSample').text,/== 4\.0|globalSupportReach/);
});

test('strict cohort/function/range guards reject drift, composed transforms and collisions',()=>{
  assert.throws(()=>addPointPairV3FastPath(source));
  assert.throws(()=>addPointPairV3FastPath(candidate,selector));
  for (const modified of [source.replace('pointPairReliefSource:v3-v4-parent1','pointPairReliefSource:unknown'),
    source+'\nfn pointPairV3Distance() {}',
    source+'\n// pointSampleFusion:unsupported',
    source+'\n// pointPairParentElision:unsupported',
    source.replace('var t = tEnter;','var t = tEnter + 1.0;'),
    source.replace('height += (camera.x - parentHeight)', 'height += (camera.x + parentHeight)'),
    source.replace('let moat = uGravityBodyRadius()', 'let moat = 2.0 * uGravityBodyRadius()'),
    source.replace('return globalReliefPrimaryHeight(lat, lon);','return 0.0;'),
    source+'\n'+range(source,'globalReliefTraceSample').text])
    assert.throws(()=>addPointPairV3FastPath(modified,selector));
  assert.throws(()=>addPointPairV3FastPath(source,{functionRange(s,n){
    const found=range(s,n);return {...found,start:found.start+1};
  }}));
  const single=specializeSinglePointReliefSource(h.ray.createGlobalReliefWGSL(),range);
  assert.throws(()=>addPointPairV3FastPath(single,selector));
});

test('current complete pair modules keep every root and unrelated function unchanged',()=>{
  const singleParams={...params,reliefSourceCapability:'single-point-v3'};
  const singleGraph=h.manifest.buildSpecularTransportWGSL(h.ray,singleParams);
  const modules = {
    trace:h.manifest.buildRayPassWGSL(h.ray,'trace',params),
    specularExpand:graph.files['specular-expand.wgsl'],
    specularLighting:source,
    specularSolar:graph.files['specular-solar-lighting.wgsl'],
  };
  const singles={trace:h.manifest.buildRayPassWGSL(h.ray,'trace',singleParams),
    specularExpand:singleGraph.files['specular-expand.wgsl'],
    specularLighting:singleGraph.files['specular-lighting.wgsl'],
    specularSolar:singleGraph.files['specular-solar-lighting.wgsl']};
  for (const [id,code] of Object.entries(modules)) {
    const result=addPointPairV3FastPath(code,selector);
    const single=fuseSinglePointTraceSample(singles[id],range);
    for (const [from,to] of Object.entries(names)) {
      let expected=range(single,from).text;
      for (const [a,b] of Object.entries(names)) expected=expected.replace(new RegExp(`\\b${a}(?=\\s*\\()`, 'g'),b);
      assert.equal(range(result,to).text,expected,`${id}:${to}`);
    }
    for (const match of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) if (match[1]!=='globalReliefTraceSample')
      assert.equal(range(result,match[1]).text,range(code,match[1]).text,`${id}:${match[1]}`);
  }
});

test('complete generated current pair candidate modules validate through existing Naga host',t=>{
  const executable=process.env.AIR_WGSL_VALIDATE || resolve('native/target/debug/wgsl-validate.exe');
  if (!existsSync(executable)) { t.skip('Existing Naga validation executable unavailable; no build attempted'); return; }
  const modules={trace:h.manifest.buildRayPassWGSL(h.ray,'trace',params),
    specularExpand:graph.files['specular-expand.wgsl'],specularLighting:source,
    specularSolar:graph.files['specular-solar-lighting.wgsl']};
  for (const [id,code] of Object.entries(modules)) {
    const output=spawnSync(executable,[],{input:addPointPairV3FastPath(code,selector),encoding:'utf8',timeout:30000});
    assert.equal(output.status,0,`${id}: ${output.error ?? ''}\n${output.stdout}\n${output.stderr}`);
  }
});

test('pure opt-in module does not register or alter host/default source gates',()=>{
  const code=readFileSync(new URL('../shaders/webgpu/point-pair-v3-fast-path.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(code,/\b(?:window|globalThis|process|document|fetch)\b|registerPoint|node:/);
  assert.equal(code.split("import {fuseSinglePointTraceSample} from './point-sample-fusion.mjs';").length,2);
  assert.doesNotMatch(candidate,/\/\/ singlePointReliefSource:|\/\/ pointSampleFusion:|\/\/ pointParentElision:/);
  assert.equal(source,graph.files['specular-lighting.wgsl']);
});
