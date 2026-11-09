import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildIndirectHitReference} from '../shaders/webgpu/indirect-hit-reference.mjs';

const h = await loadRayTransport('glass');
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
const selector = h.window.EngineWgslModuleSelector;
const sceneLayout = {entries:h.window.EngineWebGPUProPipelines.getProResourceContracts().sceneLayout};
const params = {maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false};
const build = extra => h.manifest.buildRayPassWGSL(h.ray,'indirect',{...params,...extra});
const canonical = build();
const options = {canonical,selector,sceneLayout};
const stage = buildIndirectHitReference(options);
const fn = (source,name) => selector.functionRange(source,name).text;

test('independent hit helper changes ONLY name and exact point-origin miss block',()=>{
  const expected = fn(canonical,'secondaryBounceRadiance')
    .replace('fn secondaryBounceRadiance(','fn indirectHitReferenceRadiance(')
    .replace('  if (h.t < 0.0) {\n    return getDiffuseSkyColorAt(ro, rd);\n  }\n','');
  assert.equal(fn(stage.code,'indirectHitReferenceRadiance'),expected);
  for (const name of ['indirectSunVisibility','sunAtmosphereColor','opticalDepthToSun','intersectGravityBody'])
    assert.equal(fn(stage.code,name),fn(canonical,name),name);
  const names = [...selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)]
    .map(m=>m[1]).filter(n=>!n.startsWith('indirectHitReference'));
  assert.ok(names.length > 20,'actual transitive physical/root closure');
  for (const name of names) assert.equal(fn(stage.code,name),fn(canonical,name),name);
  assert.match(fn(stage.code,'indirectSunVisibility'),/intersectGravityBody\(ro, sunDir\)/);
  assert.match(fn(stage.code,'opticalDepthToSun'),/intersectGravityBody\(pos \+ up \* SURFACE_RAY_BIAS, sunDir\)/);
  assert.doesNotMatch(stage.code,/\b(?:traceScene\w*|getDiffuseSkyColor\w*|integrateAtmosphereSegment\w*|bodyQueryResults|indirectSkyHitResults)\s*[(\[]/);
  assert.doesNotMatch(stage.code,/\bfn secondaryBounceRadiance\b/);
});

test('ABI has independent 80B inputs, 16B outputs and explicit exact resource roles',()=>{
  assert.equal(stage.id,'hitReference');
  assert.equal(stage.entryPoint,stage.manifest.entryPoint);
  assert.deepEqual(stage.manifest.workgroupSize,[64,1,1]);
  assert.equal(stage.manifest.inputStride,80);
  assert.equal(stage.manifest.outputStride,16);
  assert.equal(stage.manifest.admissionBytes,16);
  assert.deepEqual(stage.manifest.inputOffsets,{ro:0,rd:16,hitNormalT:32,hitColorEmission:48,meta:64});
  assert.deepEqual(stage.manifest.admissionOffsets,{count:0,tag:4,pad0:8,pad1:12});
  assert.deepEqual(stage.bindGroups[3].entries,[
    {binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:80}},
    {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:16}},
    {binding:2,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
  ]);
  assert.deepEqual(stage.bindGroups[1].entries,[]);
  assert.deepEqual(stage.bindGroups[2].entries,[]);
  assert.equal(stage.resources['3:0'],'referenceInput');
  assert.equal(stage.resources['3:1'],'referenceOutput');
  assert.equal(stage.resources['3:2'],'referenceAdmission');
  for (const e of stage.bindGroups[0].entries) assert.equal(stage.resources[`0:${e.binding}`],`scene:${e.binding}`);
  assert.equal(Object.keys(stage.resources).length,stage.bindGroups.flatMap(g=>g.entries).length);
  assert.ok(Object.values(stage.resources).every(Boolean));
  const record = new ArrayBuffer(80), f = new Float32Array(record), u = new Uint32Array(record);
  for (const [name,offset] of Object.entries(stage.manifest.inputOffsets)) {
    if (name==='meta') u.set([17,1,0,0],offset/4);
    else f.set([offset+1,offset+2,offset+3,offset+4],offset/4);
  }
  assert.deepEqual([...f.slice(8,12)],[33,34,35,36]);
  assert.deepEqual([...f.slice(12,16)],[49,50,51,52]);
  assert.deepEqual([...u.slice(16,20)],[17,1,0,0]);
  assert.ok(stage.manifest.hostRequirements.some(v=>v.includes('NaN-poison')));
  assert.deepEqual(buildIndirectHitReference(options),stage);
});

test('source-form, legacy energy, nonpoint, collision and bad descriptor drift fail closed',()=>{
  for (const extra of [{physicalIndirect:false},{pointDiffuseSky:false}])
    assert.throws(()=>buildIndirectHitReference({...options,canonical:build(extra)}),/physical point-origin/);
  for (const [before,after] of [
    ['return getDiffuseSkyColorAt(ro, rd);','return getDiffuseSkyColorAt(ro, rd) * 1.15;'],
    ['if (h.t < 0.0)','if (h.t <= 0.0)'],
    ['return direct;','return direct * 0.32;'],
    ['return diffuseSurface * indirect * 0.25;','return diffuseSurface * indirect * (0.25 * 0.32);'],
    ['sunVisible = indirectSunVisibility(pos, h.normal, sunDir);','sunVisible = 1.0;'],
  ]) {
    const name = before.includes('diffuseSurface') ? 'pathIndirect' : 'secondaryBounceRadiance';
    const original = fn(canonical,name);
    assert.ok(original.includes(before));
    const changed = canonical.replace(original,original.replace(before,after));
    assert.throws(()=>buildIndirectHitReference({...options,canonical:changed}),/Unsupported/);
  }
  for (const suffix of ['\nconst indirectHitReferenceIntruder = 0u;',
    '\n@group(3) @binding(9) var<storage,read> intruder:array<f32>;'])
    assert.throws(()=>buildIndirectHitReference({...options,canonical:canonical+suffix}),/collision/);
  assert.throws(()=>buildIndirectHitReference(),/descriptor required/);
  assert.throws(()=>buildIndirectHitReference({...options,sceneLayout:{entries:[]}}),/layout/);
  assert.throws(()=>buildIndirectHitReference({...options,selector:{...selector,selectStageModuleSource(source,entry){
    return selector.selectStageModuleSource(source,entry).replace('let tBody = intersectGravityBody(ro, sunDir);','let tBody = -1.0;');
  }}}),/dependency changed/);
});

test('actual canonical variants retain exact dependency identities and fit eight storage buffers',t=>{
  for (const extra of [{},{globalRelief:false},{worldGeometry:false,globalRelief:false},
    {orbitalGeometry:true,primaryWater:true,cloudTransport:true,lineLighting:true}]) {
    const source = build(extra), s = buildIndirectHitReference({...options,canonical:source});
    const entries = s.bindGroups.flatMap(g=>g.entries);
    assert.equal(s.storageBuffers,entries.filter(e=>e.buffer && e.buffer.type!=='uniform').length);
    assert.ok(s.storageBuffers<=8);
    assert.equal(s.storageTextures,0);
    const declarations = [...selector.maskStageComments(s.code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)];
    assert.equal(declarations.length,entries.length);
    for (const [,g,b] of declarations) assert.ok(s.bindGroups[Number(g)].entries.some(e=>e.binding===Number(b)));
    for (const name of ['intersectGravityBody','indirectSunVisibility','opticalDepthToSun','sunAtmosphereColor'])
      assert.equal(fn(s.code,name),fn(source,name));
    t.diagnostic(`${JSON.stringify(extra)}: ${s.storageBuffers} SSBO, ${s.storageTextures} storage textures`);
  }
});

test('entry guards precede input loads and canonical evaluation; only finite results publish',()=>{
  const main = fn(stage.code,stage.entryPoint);
  const load = main.indexOf('let record = indirectHitReferenceInput[lane]');
  for (const guard of ['gid.y != 0u','gid.z != 0u','indirectHitReferenceAdmission.tag == 0u',
    'lane >= indirectHitReferenceAdmission.count','lane >= arrayLength(&indirectHitReferenceInput)',
    'lane >= arrayLength(&indirectHitReferenceOutput)']) assert.ok(main.indexOf(guard)>=0 && main.indexOf(guard)<load,guard);
  assert.match(main,/record.metadata.x != indirectHitReferenceAdmission.tag \|\| record.metadata.y != 1u/);
  assert.match(main,/record.metadata.z != 0u \|\| record.metadata.w != 0u/);
  for (const field of ['ro','rd','hitNormalT','hitColorEmission']) assert.ok(main.includes(`!indirectHitReferenceFinite(record.${field})`));
  assert.match(main,/record.hitNormalT.w < 0.0/);
  assert.match(main,/record.hitColorEmission.w < 0.0 \|\| record.hitColorEmission.w > 0.001/);
  assert.match(main,/abs\(dot\(record.rd.xyz,record.rd.xyz\) - 1.0\) > 0.0001/);
  assert.match(main,/var h = makeHit\(\);\s+h.normal = record.hitNormalT.xyz; h.t = record.hitNormalT.w;\s+h.color = record.hitColorEmission.xyz; h.emission = record.hitColorEmission.w;/);
  assert.match(main,/let value = vec4f\(indirectHitReferenceRadiance\(record.ro.xyz,record.rd.xyz,h\),1.0\);/);
  assert.match(main,/if \(!indirectHitReferenceFinite\(value\)\) \{ return; \}\s+indirectHitReferenceOutput\[lane\] = value;/);
  assert.equal((main.match(/indirectHitReferenceOutput\[lane\] =/g)||[]).length,1);
  assert.match(fn(stage.code,'indirectHitReferenceFinite'),/bitcast<vec4u>\(value\) & vec4u\(0x7f800000u\)/);
});

// Execute the actual entry's admission prefix with scalar/vector host adapters.
// This checks poison-preserving control flow, not WGSL execution or GPU behavior.
test('source-derived admission rejects stale, out-of-bounds, nonfinite, miss and emissive lanes',()=>{
  let prefix = fn(stage.code,stage.entryPoint).split('  var h = makeHit();')[0];
  prefix = prefix.slice(prefix.indexOf('{')+1)
    .replaceAll('0u','0').replaceAll('1u','1')
    .replaceAll('arrayLength(&indirectHitReferenceInput)','inputLength')
    .replaceAll('arrayLength(&indirectHitReferenceOutput)','outputLength')
    .replaceAll('indirectHitReferenceAdmission','admission')
    .replace('indirectHitReferenceInput[lane]','load(lane)')
    .replaceAll('indirectHitReferenceFinite','finite').replaceAll('return;','return false;');
  const check = new Function('gid','admission','inputLength','outputLength','load','finite','abs','dot',prefix+'\nreturn true;');
  const v = a=>({x:a[0],y:a[1],z:a[2],w:a[3],xyz:a.slice(0,3),values:a});
  const good = ()=>({ro:v([0,0,0,0]),rd:v([0,1,0,0]),hitNormalT:v([1,0,0,2]),
    hitColorEmission:v([0.5,0.5,0.5,0]),metadata:v([17,1,0,0])});
  const run = ({gid={x:0,y:0,z:0},admission={count:1,tag:17,pad0:0,pad1:0},inputLength=1,outputLength=1,record=good()}={})=>{
    let loads=0;
    const accepted=check(gid,admission,inputLength,outputLength,i=>{loads++; assert.ok(i<inputLength); return record;},
      a=>a.values.every(Number.isFinite),Math.abs,(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0));
    return {accepted,loads};
  };
  assert.equal(run().accepted,true);
  for (const change of [{gid:{x:1,y:0,z:0}},{gid:{x:0,y:1,z:0}},{gid:{x:0,y:0,z:1}},
    {inputLength:0},{outputLength:0},{admission:{count:0,tag:17,pad0:0,pad1:0}},
    {admission:{count:1,tag:0,pad0:0,pad1:0}},{admission:{count:1,tag:17,pad0:1,pad1:0}}])
    assert.deepEqual(run(change),{accepted:false,loads:0});
  for (const [field,index,value] of [['metadata',0,18],['metadata',1,0],['metadata',2,1],['metadata',3,1],
    ['hitNormalT',3,-1],['hitColorEmission',3,0.002],['hitColorEmission',3,-1],['rd',1,0],['rd',1,2]]) {
    const record=good(); const a=[...record[field].values]; a[index]=value; record[field]=v(a);
    assert.equal(run({record}).accepted,false,`${field}[${index}]=${value}`);
  }
  for (const field of ['ro','rd','hitNormalT','hitColorEmission']) for (let i=0;i<4;i++)
    for (const bad of [NaN,Infinity,-Infinity]) {
      const record=good(),a=[...record[field].values]; a[i]=bad; record[field]=v(a);
      assert.equal(run({record}).accepted,false,`${field}[${i}]=${bad}`);
    }
});

test('source-derived publication leaves poisoned output for every nonfinite RGB channel',()=>{
  const finiteSource = fn(stage.code,'indirectHitReferenceFinite');
  assert.equal(finiteSource,`fn indirectHitReferenceFinite(value:vec4f)->bool {
  return all((bitcast<vec4u>(value) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}`);
  const finite = value => [...new Uint32Array(new Float32Array(value).buffer)]
    .every(bits=>(bits & 0x7f800000)!==0x7f800000);
  const main = fn(stage.code,stage.entryPoint);
  const tail = main.slice(main.indexOf('  if (!indirectHitReferenceFinite(value))'),-1)
    .replaceAll('indirectHitReferenceFinite','finite');
  const publish = new Function('value','finite','indirectHitReferenceOutput','lane',tail);
  for (let channel=0;channel<3;channel++) for (const invalid of [NaN,Infinity,-Infinity]) {
    const value=[0.25,0.5,1,1]; value[channel]=invalid;
    const poison=[NaN,NaN,NaN,0], output=[poison];
    publish(value,finite,output,0);
    assert.equal(output[0],poison);
  }
  for (const value of [[0,0,0,1],[0.25,1,16,1],[-1,1e-40,3.4028234663852886e38,1]]) {
    const output=[[NaN,NaN,NaN,0]];
    publish(value,finite,output,0);
    assert.equal(output[0],value);
  }
});

const validator = new URL('../native/target/debug/wgsl-validate.exe',import.meta.url);
test('existing Naga binary validates actual canonical hit-reference variants, not GPU pipelines',
  {skip:!existsSync(validator)},()=>{
    for (const extra of [{},{globalRelief:false},{worldGeometry:false,globalRelief:false},
      {orbitalGeometry:true,primaryWater:true,cloudTransport:true,lineLighting:true}]) {
      const s = buildIndirectHitReference({...options,canonical:build(extra)});
      const result=spawnSync(fileURLToPath(validator),{input:s.code,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
      assert.equal(result.status,0,`${JSON.stringify(extra)}: ${result.error ?? result.stderr}`);
    }
  });
