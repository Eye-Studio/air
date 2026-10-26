import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import { buildLabScenePacket } from '../native/tools/export-lab-scene.mjs';

const read=path=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
function scene() {
  const context={window:{},Math};
  vm.runInNewContext(read('engine/scene-lab-room.js'),context);
  return context.window.EngineSceneLabRoom.createLabRoomScene({maxSpheres:32,playerIndex:0,sceneSeed:1});
}
const factor=(radius,ndotl,integral)=>Math.min(2*radius*ndotl*integral/Math.PI,1);

test('line radiance keeps its continuous weak tail instead of a pre-emission cutoff',()=>{
  for(const file of ['shaders/webgpu/ray-line-lights.js','shaders/webgpu/character-lit.js']) {
    const context={window:{}};
    vm.runInNewContext(read(file),context);
    const chunks=context.window.EngineShaderChunks;
    const source=file.endsWith('ray-line-lights.js')
      ? chunks.webgpuRay.createRayLineLightShadingWGSL(true)
      : chunks.webgpuCharacterLit.createCharacterLitWGSL(32,32,8);
    const body=source.slice(source.indexOf('fn shadeLineLights('),source.indexOf('return sum;',source.indexOf('fn shadeLineLights(')));
    assert.doesNotMatch(body,/if\s*\([^]*?continue;/,'all lamp contributions must reach accumulation');
    assert.match(body,/sum = sum \+ surfColor \* irr \* (energy|emission);/);
  }
  const radiance=289.026524130261;
  const boundary=Math.sqrt(0.000001/3);
  const below=boundary*(1-1e-6), above=boundary*(1+1e-6);
  assert.ok(radiance*below>0.16,'the removed threshold discarded a visible linear signal');
  assert.ok(Math.abs(radiance*above-radiance*below)<1e-6,'no jump across the old threshold');
});

test('primary and reflected emitter hits return the same scene-linear radiance',()=>{
  const direct=read('shaders/webgpu/ray-shading.js');
  const reflected=read('shaders/webgpu/ray-shading-reflection.js');
  for(const [source,name] of [[direct,'shadeInternal'],[reflected,'reflectionRadiance']]) {
    assert.match(source,new RegExp(`fn ${name}\\([^]*?\\) -> vec3f \\{\\s*if \\(hit\\.emission > 0\\.001\\) \\{\\s*return hit\\.color \\* hit\\.emission;\\s*\\}`));
  }
  const fixture=read('shaders/webgpu/ray-scene.js');
  assert.match(fixture,/hit\.emission = select\(0\.0, -refl, refl < 0\.0\);/);
  const tube=read('shaders/webgpu/ray-line-lights.js');
  assert.match(tube,/hit\.color = light\.colorPad\.xyz;\s*hit\.emission = emission;/);
});

test('both shader paths normalize projected width and Lambert reflectance, not arbitrary gain',()=>{
  for(const file of ['shaders/webgpu/ray-line-lights.js','shaders/webgpu/character-lit.js']) {
    const source=read(file);
    assert.match(source,/let viewFactor = min\(2\.0 \* physicalRadius \* ndotl \* integral \/ 3\.14159265359, 1\.0\);/);
    assert.match(source,/return lampCol \* viewFactor \* visibility;/);
    assert.doesNotMatch(source,/emission \* 1\.15/);
  }
});

test('local-only diagnostic camera includes emitter and floor reflection',()=>{
  const source=read('env/browser/app.js');
  assert.match(source,/'lab-light-radiometry'/);
  assert.match(source,/precisionQAView === 'lab-light-radiometry'[\s\S]*?freeCamPos = \{ x: 4, y: 3, z: -32 \};[\s\S]*?fov = 125;/);
  // Existing projection uses half-height UVs: test the actual angular framing.
  const forward=[-4,-2,16];
  const norm=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const f=norm(forward), right=norm(cross([0,1,0],f)), up=norm(cross(f,right));
  const halfHeight=0.5*Math.tan(125*Math.PI/360);
  for(const y of [12.19,-12.19]) {
    const ray=[-4,y-3,16];
    const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
    assert.ok(Math.abs(dot(ray,up)/dot(ray,f))<halfHeight,'physical and virtual emitter fit vertically');
  }
});

test('finite emitter diffuse bound cannot exceed source radiance for one lamp',()=>{
  for(const radius of [0.001,0.025,0.5,2])for(const d0 of [0.001,0.01,0.1,1,10,100]) {
    const d=Math.max(d0,radius);
    const integral=2*Math.atan(12/d)/d;
    for(const cos of [0,0.2,0.5,1]) {
      const weight=factor(radius,cos,integral);
      assert.ok(weight>=0 && weight<=1);
      for(const albedo of [0,0.2,0.96,1])assert.ok(289.026524130261*albedo*weight<=289.026524130261);
    }
  }
  assert.equal(factor(0.025,1,1000),1,'near-field line approximation must remain bounded');
  assert.equal(factor(0.025,0,1000),0);
  assert.equal(factor(0,1,10),0);
  assert.equal(factor(0.05,0.5,1),2*factor(0.025,0.5,1),'far-field projected width scales with diameter');
});

test('Lab source and fixture agree while old far-field illumination and raster proxy are preserved',()=>{
  const built=scene();
  const objects=built.sceneObjects;
  assert.ok(Array.isArray(objects),'scene exposes authored objects');
  const lights=objects.filter(o=>o.type==='lineLight');
  assert.equal(lights.length,2);
  const native=buildLabScenePacket({sceneSeed:1});
  assert.match(read('native/src/scene/lab_room.rs'),/include_str!\(concat!\(env!\("OUT_DIR"\), "\/lab-scene.json"\)\)/);
  const proxyExpression=read('env/browser/app.js').match(/intensity: (obj\.emission[^,\n]+),/)[1];
  const actualRasterProxy=new Function('obj',`return ${proxyExpression};`);
  for(const [index,lamp] of lights.entries()) {
    const body=objects.find(o=>o.name===`${lamp.name}.body`);
    assert.equal(body.emission,lamp.emission);
    assert.equal(Math.fround(native.line_lights[index].emission),Math.fround(lamp.emission));
    const bodyIndex=objects.filter(o=>o.type==='box').indexOf(body);
    assert.equal(native.geometry.boxes[bodyIndex].reflectivity,-lamp.emission,
      'native imported fixture publishes the same emissive material');
    const calibrated=lamp.emission*2*lamp.radius/Math.PI;
    assert.ok(Math.abs(calibrated-4*1.15)<1e-10);
    const rasterProxy=actualRasterProxy(lamp);
    assert.ok(Math.abs(rasterProxy-48)<1e-9);
    for(const integral of [0.01,0.1,1,5])assert.ok(Math.abs(lamp.emission*factor(lamp.radius,0.5,integral)-4*1.15*0.5*integral)<1e-10);
  }
});
