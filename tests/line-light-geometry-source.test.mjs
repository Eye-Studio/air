import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const factorySource=readFileSync(new URL('../shaders/webgpu/ray-scene.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const loop=`  for (var i = 0; i < lineLightCount(); i = i + 1) {
    if (uLineLightDrawGeometry() < 0.5) { break; }
    let lineHit = intersectLineLight(ro, rd, lineLights[i]);
    if (lineHit.t > 0.0 && (hit.t < 0.0 || lineHit.t < hit.t)) {
      hit = lineHit;
      hit.isRing = 0.0;
    }
  }
`;
function factory(source=factorySource){
  const scope=vm.createContext({window:{}});vm.runInContext(source,scope);
  return scope.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL;
}

test('default scene bytes unchanged; false removes only the complete canonical geometry branch',()=>{
  const build=factory(),original=build();
  assert.equal(build({lineLightGeometry:true}),original);
  assert.equal(build({lineLightGeometry:undefined}),original);
  assert.equal(original.split(loop).length,2);
  assert.equal(build({lineLightGeometry:false}),original.replace(loop,''));
  for(const orbitalGeometry of [true,false])for(const primaryWater of [true,false]){
    const options={orbitalGeometry,primaryWater};
    assert.equal(build({...options,lineLightGeometry:false}),build(options).replace(loop,''));
  }
});

test('malformed flags, canonical anchor drift and duplicated geometry fail closed',()=>{
  for(const value of [0,1,null,'false',{},[]])assert.throws(()=>factory()({lineLightGeometry:value}));
  const drift=factorySource.replace('if (uLineLightDrawGeometry() < 0.5) { break; }',
    'if (uLineLightDrawGeometry() < 0.6) { break; }');
  assert.throws(()=>factory(drift)({lineLightGeometry:false}),/geometry branch changed/);
  const duplicate=factorySource.replace(loop,loop+loop);
  assert.throws(()=>factory(duplicate)({lineLightGeometry:false}),/geometry branch changed/);
});

test('manifest propagates exact capability without suppressing actual direct/glass lighting',async()=>{
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const params={maxSpheres:32,worldGeometry:true,lineLighting:true,globalRelief:true,primaryWater:false,cloudTransport:false};
  for(const id of ['direct','glass']){
    const original=h.manifest.buildRayPassWGSL(ray,id,params);
    assert.equal(h.manifest.buildRayPassWGSL(ray,id,{...params,lineLightGeometry:true}),original);
    const changed=h.manifest.buildRayPassWGSL(ray,id,{...params,lineLightGeometry:false});
    const range=h.window.EngineWgslModuleSelector.functionRange;
    for(const name of ['shadeLineLights','lineLightIrradiance','headlampShadow','shadeInternal'])
      assert.equal(range(changed,name).text,range(original,name).text);
    assert.doesNotMatch(range(changed,'traceSceneResult').text,/intersectLineLight\s*\(|uLineLightDrawGeometry\s*\(/);
    assert.equal(range(changed,'traceSceneResult').text,range(original,'traceSceneResult').text.replace(loop,''));
    for(const value of [0,null,'false'])assert.throws(()=>h.manifest.buildRayPassWGSL(ray,id,{...params,lineLightGeometry:value}),/boolean/);
  }
});

test('actual detailed transport graphs leave expensive lighting stages byte-identical',async()=>{
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,cloudTransport:false,
    globalRelief:true,lineLighting:true,reliefSourceCapability:'point-pair-v3-v4'};
  const expected={Direct:[],Glass:['glass-prepare.wgsl','glass-expand.wgsl'],Specular:['specular-expand.wgsl'],
    Glossy:['glossy-center.wgsl','glossy-rays.wgsl','glossy-expand.wgsl']};
  for(const [family,changedFiles]of Object.entries(expected)){
    const build=h.manifest['build'+family+'TransportWGSL'];
    const canonical=build(ray,params),candidate=build(ray,{...params,lineLightGeometry:false});
    assert.deepEqual(candidate.manifest,canonical.manifest);
    assert.deepEqual(Object.keys(candidate.files),Object.keys(canonical.files));
    assert.deepEqual(Object.keys(canonical.files).filter(file=>canonical.files[file]!==candidate.files[file]),changedFiles);
    for(const file of Object.keys(canonical.files)){
      if(changedFiles.includes(file)){
        assert.ok(candidate.files[file].length<canonical.files[file].length);
        assert.doesNotMatch(candidate.files[file],/\bfn\s+intersectLineLight\s*\(/);
      }else assert.equal(candidate.files[file],canonical.files[file]);
    }
  }
});
