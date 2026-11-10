import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {restoreHistoricalIndirectTick} from './helpers/render-tick-source-revision.mjs';
import {restoreIllustrativeStellarSource} from './helpers/stellar-source-revision.mjs';
import {restoreConstantSourceFog} from './helpers/forest-historical-source.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {restoreCharacterEmissionFloorV0} from './helpers/character-source-revision.mjs';
import {createRocketPlumeWGSL} from '../shaders/webgpu/rocket-plume.mjs';
import {restoreHistoricalOpticsSafety} from './helpers/optics-safety-source-revision.mjs';
import {restorePreRgbAtmosphereWGSL} from './helpers/rgb-atmosphere-history.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),sha=b=>createHash('sha256').update(b).digest('hex');
function wgslFiles(directory,{historicalTick=false}={}){
 const files=[];
 function walk(p){for(const e of readdirSync(p,{withFileTypes:true})){
  const path=join(p,e.name);if(e.isDirectory())walk(path);else if(e.name.endsWith('.wgsl')){
   const raw=readFileSync(path);
   const source=historicalTick?restoreIllustrativeStellarSource(raw.toString()):raw.toString();
   if(historicalTick&&e.name==='rocket-plume.wgsl')assert.equal(raw.toString(),createRocketPlumeWGSL({metricDepth:true,litSmoke:true}));
   const historic=historicalTick&&e.name==='rocket-plume.wgsl'?createRocketPlumeWGSL({metricDepth:true})
    :historicalTick&&e.name==='local-fog-compose.wgsl'?restoreConstantSourceFog(source)
    :historicalTick&&e.name==='character.wgsl'?restoreCharacterEmissionFloorV0(source):source;
   const data=historicalTick?Buffer.from(restoreHistoricalIndirectTick(restoreHistoricalOpticsSafety(restorePreRgbAtmosphereWGSL(historic)))):raw;
   files.push({file:relative(directory,path).replaceAll('\\','/'),bytes:data.length,sha256:sha(data)});
  }
 }}walk(directory);return files.sort((a,b)=>a.file<b.file?-1:a.file>b.file?1:0);
}

test('temporary forest assembly reconstructs pinned pre-tick legacy WGSL and exports current shared absence sources', {timeout:60000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'air-forest-profile-'));
 // Read-only digest of ordinary outputs before/after; never generate there.
 const ordinary=join(root,'native/shaders/generated'),before=wgslFiles(ordinary);
 try{
  const result=spawnSync(process.execPath,[join(root,'native/tools/assemble-shaders.mjs'),'--out-dir',directory],
   {cwd:root,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:4*1024**2,env:{...process.env,AIR_GLASS_SKY_STAGE:'0'}});
  assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
  const read=file=>readFileSync(join(directory,file),'utf8'),catalog=JSON.parse(read('ray-native-profiles.json'));
  assert.equal(read('local-fog-compose.wgsl'),createLocalFogComposeWGSL({preparedView:true}),'Current prepared solar-scattering output remains independently qualified from historical reconstruction');
  assert.deepEqual(catalog.profiles.map(p=>p.id),['lab','world-dry','world-dry-lit','world-dry-relief','world-water','forest']);
  assert.deepEqual(catalog.profiles.find(p=>p.id==='world-dry-lit').params,
   {maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:true,orbitalGeometry:false});
  const forest=catalog.profiles.find(p=>p.id==='forest'),params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false};
  assert.deepEqual(forest.params,params);
  await t.test('historical pre-tick reconstruction: all 188 legacy WGSL paths, lengths and hashes remain pinned; not GPU requalification',()=>{
   const legacy=wgslFiles(directory,{historicalTick:true}).filter(p=>
    !p.file.startsWith('ray-profiles/forest/')&&!p.file.startsWith('ray-profiles/world-dry-lit/'));
   // Captured by the pre-change assembler in a fresh temporary output directory.
   assert.equal(legacy.length,188);assert.equal(legacy.reduce((s,p)=>s+p.bytes,0),8532650);
   assert.equal(sha(JSON.stringify(legacy)),'f848b474804d05816a1d01d5f4ecaf2937522bc5cf4cfb5e3329685c3a340fd6');
  });
  const h=await loadRayTransport('glass'),fn=(code,name)=>h.window.EngineWgslModuleSelector.functionRange(code,name).text;
  h.ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  await t.test('new trace, all four transports and eight atomic passes use the same canonical factories',()=>{
   assert.equal(read(forest.traceFile),h.manifest.buildRayPassWGSL(h.ray,'trace',params));
   assert.equal(fn(read(forest.traceFile),'uGravityBodyRadius'),fn(h.ray.createRayHeaderWGSL(32,true),'uGravityBodyRadius'));
   assert.match(fn(read(forest.traceFile),'uGravityBodyRadius'),/return u\.characterParams\.y;/);
   const expectedScene=fn(h.ray.createRaySceneWGSL({orbitalGeometry:false}),'traceOpaqueSceneResult');
   const builds={direct:'buildDirectTransportWGSL',glass:'buildGlassTransportWGSL',specular:'buildSpecularTransportWGSL',glossy:'buildGlossyTransportWGSL'};
   for(const graph of forest.graphs){
    const resolved=graph.id==='direct'?{...params,proPrimarySkyMiss:true}:graph.id==='glass'?{...params,glassSkyStage:false}:
     graph.id==='specular'?{...params,reliefDirectionalBounds:false,solarParentDirectionalBounds:false}:params;
    const expected=h.manifest[builds[graph.id]](h.ray,resolved);
    assert.equal(graph.bytesPerPixel,expected.manifest.bytesPerPixel);
    for(const stage of graph.stages){
     const name=stage.file.slice(stage.file.lastIndexOf('/')+1),code=read(stage.file);
     assert.equal(code,expected.files[name],stage.file);
     if(code.includes('fn traceOpaqueSceneResult('))assert.equal(fn(code,'traceOpaqueSceneResult'),expectedScene,stage.file);
    }
   }
   assert.equal(forest.graphs.length,4);assert.equal(forest.passes.length,8);
   for(const pass of forest.passes)assert.equal(read(pass.file),h.manifest.buildRayPassWGSL(h.ray,pass.id,params),pass.file);
   assert.equal(fn(read(forest.traceFile),'traceOpaqueSceneResult'),expectedScene);
  });
  await t.test('generated orbital table is separate and build validates the six profiles explicitly',()=>{
   const rust=read('ray-native-profiles.rs'),table=rust.split('pub const ORBITAL_GEOMETRY_CAPABILITIES:')[1]?.split('];')[0];assert.ok(table);
   for(const id of ['full',...catalog.profiles.map(p=>p.id)])assert.ok(table.includes(`("${id}", ${id!=='forest'&&id!=='world-dry-lit'}),`));
   assert.match(rust,/CAPABILITIES: &\[\(&str, bool, bool, bool\)\]/);
   const build=readFileSync(join(root,'native/build.rs'),'utf8');
   assert.match(build,/assert_eq!\(profiles\.len\(\), 6\)/);assert.match(build,/"world-water" \| "forest"/);
   assert.match(build,/assert!\(matches!\(id,[^;]*"world-dry-lit"/);
   assert.match(build,/as_bool\(\)\.expect\("strict orbitalGeometry capability"\)/);
  });
 }finally{
  rmSync(directory,{recursive:true,force:true});
  assert.deepEqual(wgslFiles(ordinary),before,'Temporary assembly must not mutate ordinary generated WGSL');
 }
});
