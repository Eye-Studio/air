import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {restoreOrbitalDimensionHistory} from './helpers/orbital-dimension-history.mjs';
import {restoreOrbitalRibFilterHistory} from './helpers/orbital-rib-filter-history.mjs';

const file=new URL('../shaders/webgpu/ray-intersections.js',import.meta.url);
const load=(text=readFileSync(file,'utf8'))=>{
  const context={window:{}};vm.runInNewContext(text,context);
  return context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL;
};

test('absent-world projection changes only exact existing constant-radius returns',async()=>{
  const x=await loadRayTransport('direct'),create=load(),world=create(),local=create({worldGeometry:false});
  assert.equal(world,create({worldGeometry:true}));let projected=world;
  // The independently checked any-hit helper is additive; retain the pinned
  // historical hash for every pre-existing intersection/helper byte.
  const historicalWorld=world.slice(0,world.indexOf('\nfn gravityBodyOccluded('));
  assert.equal(createHash('sha256').update(restoreOrbitalDimensionHistory(restoreOrbitalRibFilterHistory(historicalWorld))).digest('hex'),
    '22dc6426489c991751414e5e1ca3936c6d72d2c87419e7cba0002b7c36b64732',
    'exact world-enabled WGSL from release parent403b077');
  for(const [name,guard,result] of [
    ['intersectGravityBodyHit','  if (uGravityBodyRadius() < 0.5) { return out; }','  return out;'],
    ['heightAboveGravityBody','  if (uGravityBodyRadius() < 0.5) { return pos.y; }','  return pos.y;'],
  ]){
    const old=x.builder.functionRange(world,name).text;
    const expected=old.slice(0,old.indexOf(guard))+result+'\n}';
    assert.equal(x.builder.functionRange(local,name).text,expected);
    projected=projected.replace(old,expected);
  }
  projected=projected.replace(x.builder.functionRange(world,'gravityBodyOccluded').text,
    x.builder.functionRange(local,'gravityBodyOccluded').text);
  assert.equal(local,projected,'all other primitive/helper bytes unchanged');
  assert.match(x.builder.functionRange(local,'intersectGravityBodyHit').text,/out.t = -1.0;/);
});

test('absent-world projector rejects invalid flags and guard/function-boundary drift',()=>{
  // JavaScript template literals normalize CRLF before WGSL assembly.
  const source=readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  for(const worldGeometry of [0,1,null,'false',{},[]])assert.throws(()=>load()({worldGeometry}),/worldGeometry/);
  for(const guard of ['if (uGravityBodyRadius() < 0.5) { return out; }','if (uGravityBodyRadius() < 0.5) { return pos.y; }']){
    const changed=source.replace(guard,guard.replace('< 0.5','< 0.25'));
    assert.throws(()=>load(changed)({worldGeometry:false}),/guard changed/);
    const moved=source.replace(guard,'').replace('fn intersectBoxDistance(',
      'fn misleadingGuard()->f32 {\n  '+guard.trim()+'\n  return 0.0;\n}\nfn intersectBoxDistance(');
    assert.throws(()=>load(moved)({worldGeometry:false}),/guard changed/);
  }
  for(const next of ['intersectGravityBody','intersectPlane']){
    const changed=source.replace('\n}\n\nfn '+next+'(','\n  }\n\nfn '+next+'(');
    assert.notEqual(changed,source);assert.throws(()=>load(changed)({worldGeometry:false}),/guard changed/);
  }
});

test('all active passes forward the same capability as the published header',async()=>{
  const x=await loadRayTransport('direct');
  for(const id of ['trace','direct','glass','specular','glossy','indirect','atmosphere','resolve','output']){
    const options={maxSpheres:4,worldGeometry:false};
    const assembled=x.manifest.buildRayPassWGSL(x.ray,id,{...options,pruneStageFunctions:false});
    const source=x.manifest.buildRayPassWGSL(x.ray,id,options);
    assert.match(assembled,/fn uGravityBodyRadius\(\) -> f32 \{ return 0.0; \}/,id);
    if(source.includes('fn uGravityBodyRadius('))
      assert.match(source,/fn uGravityBodyRadius\(\) -> f32 \{ return 0.0; \}/,id);
    if(source.includes('fn intersectGravityBodyHit(')){
      assert.doesNotMatch(x.builder.functionRange(source,'intersectGravityBodyHit').text,/intersectTerrain|intersectGravityBodyShellRange/);
    }
  }
});

test('published lighting graphs prune absent terrain without changing lighting and shadow bodies',async()=>{
  const x=await loadRayTransport('direct');
  for(const role of ['Direct','Glass','Specular','Glossy']){
    const build=worldGeometry=>x.manifest['build'+role+'TransportWGSL'](x.ray,{maxSpheres:32,worldGeometry});
    const file=role.toLowerCase()+'-lighting.wgsl',world=build(true).files[file],local=build(false).files[file];
    assert.match(world,/fn intersectTerrainPatchLocalAt\(/);assert.doesNotMatch(local,/fn intersectTerrainPatchLocalAt\(/);
    const split=role!=='Glossy';
    for(const name of split?['shadeLocalInternal','headlampShadow','intersectBox','intersectSphere']:['shadeInternal','directionalShadow','getSkyColor','intersectBox','intersectSphere']){
      assert.equal(x.builder.functionRange(local,name).text,x.builder.functionRange(world,name).text,role+'/'+name);
    }
    if(split)for(const name of role==='Direct'?['shadeSolarInternal','getSkyColor']:['shadeSolarInternal','directionalShadow','getSkyColor']){
      const file=role.toLowerCase()+'-solar-lighting.wgsl';
      assert.equal(x.builder.functionRange(build(false).files[file],name).text,x.builder.functionRange(build(true).files[file],name).text,role+'/'+name);
    }
    if(role==='Direct')for(const name of ['shadeSolarVisibility','directionalShadow']){
      const file='direct-solar-visibility.wgsl';
      assert.equal(x.builder.functionRange(build(false).files[file],name).text,x.builder.functionRange(build(true).files[file],name).text,role+'/'+name);
    }
    assert.ok(local.length<world.length);
  }
});

const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
test('published absent-world lighting modules pass Naga',{
  skip:existsSync(validator)?false:'local Naga validation host unavailable',
},async()=>{
  const x=await loadRayTransport('direct');
  for(const role of ['Direct','Glass','Specular','Glossy']){
    const graph=x.manifest['build'+role+'TransportWGSL'](x.ray,{maxSpheres:32,worldGeometry:false});
    const source=graph.files[role.toLowerCase()+'-lighting.wgsl'];
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,result.stdout+result.stderr);
  }
});
