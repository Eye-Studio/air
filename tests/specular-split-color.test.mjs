// Absent-flag source/manifest hashes captured before split-color writer changes.
export const BASELINE = {
  "standardDry": {
    "files": {
      "specular-prepare.wgsl": "c6339d9041dc2617a630193c394741c4c1aafdf1a5185909f2e54afb35610110",
      "specular-expand.wgsl": "a3dda38d7a8909bfac58a9c2ffc4b2d1cf659d2b49cf1479ae97f2d0beca1356",
      "specular-lighting.wgsl": "93eb8fc21e8dbac91a7d1369b5a824fe721dd3bd8da42de1c05a75883740d459",
      "specular-solar-lighting.wgsl": "82214b949ab15e53916a2d2326e66ae7a132b76a36c686d92c68095556823542",
      "specular-compose.wgsl": "667909abaec18f344d8ba595d231a48bbe76a066f43edff8545242ef96bf85b2"
    },
    "manifest": "0b2f0d52fa1fbe3a8aeefdef3736c2dc3ff0fdccd70f2203117296e7bc49a9f9"
  },
  "dryWaterSource": {
    "files": {
      "specular-prepare.wgsl": "c6339d9041dc2617a630193c394741c4c1aafdf1a5185909f2e54afb35610110",
      "specular-expand.wgsl": "4813564714a79a1cd7c8186c7f4ff21bcb9dfa43bf0d55c060c333f2295c8060",
      "specular-lighting.wgsl": "93eb8fc21e8dbac91a7d1369b5a824fe721dd3bd8da42de1c05a75883740d459",
      "specular-solar-lighting.wgsl": "82214b949ab15e53916a2d2326e66ae7a132b76a36c686d92c68095556823542",
      "specular-compose.wgsl": "0fd3e75daf07286c47e10c1ef5177ffa12fd0d47f41a28d8d0ba4652e4cfb11e"
    },
    "manifest": "0b2f0d52fa1fbe3a8aeefdef3736c2dc3ff0fdccd70f2203117296e7bc49a9f9"
  }
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createLensStateSpecular } from '../shaders/webgpu/aperture-lens-specular.mjs';
const h=await loadRayTransport('specular');
const ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const params={maxSpheres:32,worldGeometry:false,primaryWater:false,lineLighting:true,globalSupportStep:false};
const build=options=>h.manifest.buildSpecularTransportWGSL(ray,{...params,...options});
const sha=value=>createHash('sha256').update(value).digest('hex');
const fn=(source,name)=>h.builder.functionRange(source,name).text;
const names=Object.keys(BASELINE.standardDry.files);

test('absent storage flag preserves both canonical five-file source banks and entire manifest byte hashes',()=>{
  for(const dry of [false,true]){
    const graph=build(dry?{dryWaterSource:true}:{}),expected=BASELINE[dry?'dryWaterSource':'standardDry'];
    assert.deepEqual(Object.keys(graph.files),names);
    for(const file of names)assert.equal(sha(graph.files[file]),expected.files[file],`${dry}/${file}`);
    assert.equal(sha(JSON.stringify(graph.manifest)),expected.manifest);
  }
});

const split=extra=>build({dryWaterSource:true,specularStorage:'split-color-v1',...extra});
const member=(layout,name)=>{const value=layout.members.find(v=>v.name===name);assert.ok(value,name);return value;};
const copy=value=>JSON.parse(JSON.stringify(value));

test('split storage is explicitly banked fixed4MiB, with dependent typed offsets and no AoS stride claim',()=>{
  const graph=split(),m=graph.manifest;
  assert.equal(m.layoutKind,'split-color-v1');assert.equal(m.specularStorage,'split-color-v1');
  assert.equal(m.capacity,16384);assert.equal(m.fixedBindingBytes,4194304);
  assert.equal(m.recordType,undefined);assert.equal(m.bytesPerPixel,undefined);
  assert.deepEqual(copy(m.banks),[
    {name:'headers',elementType:'SpecularHeader',offset:0,stride:80,count:16384,bytes:1310720},
    {name:'inputs',elementType:'SpecularLeafInput',offset:1310720,stride:160,count:16384,bytes:2621440},
    {name:'colors',elementType:'vec4f',offset:3932160,stride:16,count:16384,bytes:262144},
  ]);
  assert.equal(m.layouts.Hit.stride,96);assert.equal(m.layouts.SpecularStageBase.stride,64);
  assert.equal(m.layouts.SpecularHeader.stride,80);assert.equal(m.layouts.SpecularLeafInput.stride,160);
  assert.equal(member(m.layouts.SpecularHeader,'base').offset,16);
  assert.equal(member(m.layouts.SpecularLeafInput,'weight').offset,148);
  const canonicalLeaf=build().manifest.layouts.SpecularContinuationLeaf.members
    .filter(v=>v.name!=='color').map(v=>({name:v.name,type:v.type,offset:v.name==='weight'?148:v.offset}));
  assert.deepEqual(copy(m.layouts.SpecularLeafInput.members.map(({name,type,offset})=>({name,type,offset}))),copy(canonicalLeaf));
  assert.deepEqual(copy(m.layouts.SpecularHeader.members.map(({name,type,offset})=>({name,type,offset}))),[
    {name:'isSpecular',type:'f32',offset:0},{name:'usePassThrough',type:'f32',offset:4},
    {name:'atmosphereDist',type:'f32',offset:8},{name:'pad',type:'f32',offset:12},
    {name:'base',type:'SpecularStageBase',offset:16},
  ]);
  assert.equal(m.layouts.SpecularSplitScratch.size,4194304);
  assert.equal(m.layouts.SpecularSplitScratch.stride,4194304);
  assert.equal(m.layouts.SpecularSplitScratch.alignment,16);
  assert.deepEqual(copy(m.layouts.SpecularSplitScratch.members.map(({name,type,offset,size})=>({name,type,offset,size}))),[
    {name:'headers',type:'array<SpecularHeader, 16384>',offset:0,size:1310720},
    {name:'inputs',type:'array<SpecularLeafInput, 16384>',offset:1310720,size:2621440},
    {name:'colors',type:'array<vec4f, 16384>',offset:3932160,size:262144},
  ]);
  for(let i=0;i<m.banks.length;i++){
    const bank=m.banks[i];assert.equal(bank.offset%16,0);assert.equal(bank.bytes,bank.count*bank.stride);
    assert.equal(bank.offset+bank.bytes,i===2?m.fixedBindingBytes:m.banks[i+1].offset);
  }
});

test('fixed banks admit every tight partial tile and reject out-of-bank record addresses',()=>{
  const graph=split(),m=graph.manifest,source=graph.files[names[0]];
  const indexFn=fn(source,'glassTileRecordIndex');
  const expression=indexFn.match(/return ([^;]+);/)[1].replaceAll('gid.y','y')
    .replaceAll('gid.x','x').replaceAll('glassTile.extent.x','width');
  const index=new Function('x','y','width','return '+expression+';');
  let pixels=0,tiles=0;
  const address=(bank,i)=>{assert.ok(Number.isSafeInteger(i)&&i>=0&&i<m.capacity);return bank.offset+i*bank.stride;};
  for(let oy=0;oy<1356;oy+=128)for(let ox=0;ox<610;ox+=128){
    const width=Math.min(128,610-ox),height=Math.min(128,1356-oy);tiles++;
    const seen=new Uint8Array(width*height);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=index(x,y,width);assert.equal(seen[i],0);seen[i]++;pixels++;
      for(const bank of m.banks){const at=address(bank,i);assert.ok(at>=bank.offset&&at+bank.stride<=bank.offset+bank.bytes);}
    }
    assert.ok(seen.every(v=>v===1));
    if(width===98&&height===76){assert.equal(index(0,1,width),98);assert.equal(index(97,75,width),7447);}
  }
  assert.equal(tiles,55);assert.equal(pixels,827160);
  for(const bank of m.banks){assert.throws(()=>address(bank,16384));assert.throws(()=>address(bank,-1));}
});

test('five stage ownership is explicit; reachable code never reconstructs the176B leaf',()=>{
  const graph=split(),m=graph.manifest;
  assert.deepEqual(Object.keys(graph.files),names);
  assert.deepEqual(copy(m.stageOrder),['prepare','expand','lighting','solarLighting','compose']);
  assert.deepEqual(copy(m.stageOwnership),{
    prepare:{reads:[],writes:['headers']},expand:{reads:['headers'],writes:['inputs','colors']},
    lighting:{reads:['headers','inputs'],writes:['colors']},
    solarLighting:{reads:['headers','inputs','colors'],writes:['colors']},
    compose:{reads:['headers','colors'],writes:[]},
  });
  for(const [file,source] of Object.entries(graph.files)){
    const reachable=h.window.EngineWgslModuleSelector.selectStageModuleSource(source,'specularMain');
    assert.doesNotMatch(reachable,/SpecularContinuationLeaf|SpecularContinuationPixel|SpecularCompactPixel/);
    assert.match(source,/@group\(2\) @binding\(0\)/);
    assert.match(source,/@compute @workgroup_size\(8, 8(?:, 1)?\)/);
    assert.match(fn(source,'specularMain'),/glassTileRecordIndex\(gid\)/,file);
    assert.match(source,/headers: array<SpecularHeader, 16384>/);
    assert.match(source,/inputs: array<SpecularLeafInput, 16384>/);
    assert.match(source,/colors: array<vec4f, 16384>/);
    const stage=m.stageOrder[names.indexOf(file)];
    const writes=new Set();
    const withoutWrites=reachable.replace(/scratch\.(headers|inputs|colors)\[[^\]]+\](?:\.\w+)*\s*=/g,(_match,bank)=>{writes.add(bank);return '=';});
    const reads=new Set([...withoutWrites.matchAll(/scratch\.(headers|inputs|colors)\[/g)].map(v=>v[1]));
    assert.deepEqual([...writes].sort(),[...m.stageOwnership[stage].writes].sort(),`${stage} actual writes`);
    assert.deepEqual([...reads].sort(),[...m.stageOwnership[stage].reads].sort(),`${stage} actual reads`);
  }
  const compose=h.window.EngineWgslModuleSelector.selectStageModuleSource(graph.files[names[4]],'specularMain');
  assert.doesNotMatch(compose,/\.inputs\[|(?:let|var) [^;\n]*SpecularLeafInput/,'Compose loads no160B input (fixed scratch declaration retains its bank type)');
});

test('Solar receives explicit prior and retains original helper branches and FP expression order',()=>{
  for(const options of [{dryWaterSource:true}]){
    const canonical=build(options),graph=split(options);
    const a=fn(canonical.files[names[3]],'shadeSolarInternal'),b=fn(graph.files[names[3]],'shadeSolarInternal');
    assert.equal(b,a,'emission, solar predicate, multiply/add ordering and night tail are byte exact');
    const old=fn(canonical.files[names[3]],'specularSolarLight');
    const expected=old.replace('leaf: SpecularContinuationLeaf, waterMode: bool)',
      'leaf: SpecularLeafInput, waterMode: bool, prior: vec3f)')
      .replace('mainShadows, reflectionShadows, leaf.color)','mainShadows, reflectionShadows, prior)');
    assert.equal(fn(graph.files[names[3]],'specularSolarLight'),expected);
    const local=fn(canonical.files[names[2]],'specularLightLeaf')
      .replace('leaf: SpecularContinuationLeaf','leaf: SpecularLeafInput');
    assert.equal(fn(graph.files[names[2]],'specularLightLeaf'),local);
  }
});

test('opt-in rejects unsupported params, capabilities, capacities and legacy transforms fail closed',()=>{
  for(const extra of [{specularStorage:'unknown'},{specularStorage:null},{primaryWater:true},
    {worldGeometry:true},{dryWaterSource:false},{maxSpheres:64},{specularStorageCapacity:1},{unknownOption:true}]){
    assert.throws(()=>split(extra),JSON.stringify(extra));
  }
  const graph=split();
  assert.throws(()=>createLensStateSpecular({h,graph,params:{...params,primarySkyDeferred:false}}));
  assert.throws(()=>h.window.EngineSpecularShadowQueryBuilder.createSpecularShadowQueryTransport(graph));
  assert.throws(()=>h.ray.createSpecularCooperativeSkyPassWGSL(graph.files[names[3]],{
    ...params,worldGeometry:true,globalRelief:true,cloudTransport:false,bytesPerPixel:graph.manifest.bytesPerPixel,
  }));
  for(const extent of [[256,128],[0,128],[128.5,128]]){
    const base=copy(build({dryWaterSource:true}));
    const options={...params,dryWaterSource:true,specularStorage:'split-color-v1'};
    assert.doesNotThrow(()=>h.builder.createSplitColorSpecularTransport(copy(base),options),'unmutated sealed dry capacity control must pass');
    base.manifest.tileABI.defaultExtent=extent;
    assert.throws(()=>h.builder.createSplitColorSpecularTransport(base,options));
  }
});

test('direct transform rejects ownership metadata drift and hidden leaf-color consumers before rewriting',()=>{
  const api=h.builder.createSplitColorSpecularTransport;
  assert.equal(typeof api,'function','explicit transform API required');
  const options={...params,dryWaterSource:true,specularStorage:'split-color-v1'};
  for(const mutate of [
    g=>{g.manifest.layouts.SpecularContinuationLeaf.members.push({name:'unexpected',type:'f32',offset:176,size:4,alignment:4});},
    g=>{g.manifest.layouts.SpecularStageBase.members.find(v=>v.name==='applyReflection').offset=4;},
    g=>{g.manifest.layouts.Hit.members.find(v=>v.name==='normal').offset=20;},
    g=>{g.files[names[1]]=g.files[names[1]].replace('  normal: vec3f,','  normal: vec4f,');},
    g=>{g.files[names[1]]=g.files[names[1]].replace('  color: vec3f,\n  weight: f32,','  color: vec4f,\n  weight: f32,');},
    g=>{g.manifest.apertureSampleABI={generation:1};},
    g=>{g.manifest.shadowQueries={enabled:true};},
    g=>{g.files[names[4]]=g.files[names[4]].replace(
      'fn waterContains(p: vec3f) -> bool { return false; }',
      'fn waterContains(p: vec3f) -> bool { return true; }')
      +'\n// fn waterContains(p: vec3f) -> bool { return false; }\n';},
    g=>{g.files[names[4]]='/* fn waterContains(p: vec3f) -> bool { return false; } */\n'
      +g.files[names[4]].replace('fn waterContains(p: vec3f) -> bool { return false; }',
      'fn waterContains(p: vec3f) -> bool { return true; }');},
    g=>{g.files[names[2]]=g.files[names[2]].replace('fn specularLightLeaf(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {',
      'fn specularLightLeaf(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {\n  let unreviewed = leaf.color;');},
    g=>{g.files[names[3]]=g.files[names[3]].replace('  if (hit.emission > 0.001) { return prior; }',
      '  if (hit.emission > 0.002) { return prior; }');},
    g=>{const original=fn(g.files[names[4]],'attenuatePrimaryWater');
      const changed=original.replace('  return color;','  return color * 0.9;');
      assert.notEqual(changed,original,'attenuation negative must change actual helper');
      g.files[names[4]]=g.files[names[4]].replace(original,changed);},
    g=>{g.files[names[4]]+='\nfn hiddenLeafColor(leaf:SpecularContinuationLeaf)->vec3f{return leaf.color;}\n';},
  ]){
    const base=copy(build({dryWaterSource:true}));
    assert.doesNotThrow(()=>api(copy(base),options),'unmutated sealed dry source control must pass');
    const before=JSON.stringify(base);mutate(base);
    assert.notEqual(JSON.stringify(base),before,'negative control must actually mutate canonical graph');
    assert.throws(()=>api(base,options),'unreviewed payload ownership/source consumer must fail closed');
  }
});
