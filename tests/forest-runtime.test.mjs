import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {forestHierarchyRangesQaEnabled} from '../env/browser/forest-world.mjs';
import {
  buildForestVisibleHierarchy,
  buildForestVisibleUnits,
  createForestVisibilityScratch,
} from '../engine/render/forest-visible-ranges.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';

const view=(id='mono',x=0)=>({viewId:id,renderOrigin:{x:1e9,y:0,z:0},camPos:{x,y:0,z:0},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0},camForward:{x:0,y:0,z:1}});
const frame={renderWidth:64,renderHeight:32,fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:36,enableSun:true};
test('static forest transforms subtract F64 anchors before F32 and commit only presented view history',()=>{
  const layer=createStaticWorldLayer({mesh:{},anchor:[1e9+.01,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],makeViewProjection:()=>new Float32Array(16)});
  const a=layer.captureFrame(),first=a.createForView(view(),frame)[0].frame;
  assert.ok(Math.abs(first[28]-.01)<1e-7);assert.equal(first[98],0);a.discard();
  const b=layer.captureFrame();assert.equal(b.createForView(view(),frame)[0].frame[98],0);b.commit();
  const c=layer.captureFrame();assert.equal(c.createForView(view(),frame)[0].frame[98],1);
  assert.equal(c.createForView(view('right',.032),frame)[0].frame[98],0);c.commit();
  assert.throws(()=>c.commit(),/expired/);layer.dispose();assert.throws(()=>layer.captureFrame(),/disposed/);
});

test('forest is registered and uses ordinary actor/free lifecycle without global relief/detail downloads',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8'),menu=readFileSync(new URL('../env/browser/scene-menu.js',import.meta.url),'utf8');
  assert.match(menu,/'forest'/);assert.match(app,/EngineForest.createScene/);assert.match(app,/EngineForest.createWorld/);
  assert.match(app,/sceneMode !== 'forest' && window.EnginePlanetImagery/);
  assert.match(app,/obj.renderable === false/);
  assert.match(readFileSync(new URL('../index.html',import.meta.url),'utf8'),/data-scene-id="forest"/);
});

test('forest mesh and fog preserve the same local camera offset without first adding a global anchor',()=>{
  const layer=createStaticWorldLayer({mesh:{},anchor:[1e15,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],makeViewProjection:()=>new Float32Array(16)});
  const v=view('mono',.01);v.renderOrigin.x=1e15;
  const capture=layer.captureFrame(),words=capture.createForView(v,frame)[0].frame;
  assert.equal(words[28],Math.fround(-.01));
  capture.discard();layer.dispose();
});

test('local fog composes linear HDR after metric depth and preserves metadata alpha without sibling-eye sampling',async()=>{
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{UNIFORM:64,COPY_DST:8},GPUTextureUsage:{STORAGE_BINDING:8,COPY_SRC:1}});
  const buffers=[],textures=[],writes=[],copies=[],groups=[];let fence=Promise.resolve();
  const device={queue:{writeBuffer:(b,o,v)=>writes.push({b,v:v.slice()}),onSubmittedWorkDone:()=>fence},
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
    createComputePipelineAsync:async d=>({getBindGroupLayout:()=>d.layout.bindGroupLayouts[0]}),createBindGroup:d=>(groups.push(d),d),
    createBuffer:d=>{const b={...d,dead:0,destroy(){this.dead++;}};buffers.push(b);return b;},
    createTexture:d=>{const t={...d,width:d.size[0],height:d.size[1],dead:0,createView(){return {owner:this};},destroy(){this.dead++;}};textures.push(t);return t;}};
  const pass=await createWebGPULocalFog(device);assert.equal(textures.length,0);
  const texture=format=>({width:64,height:32,format,createView(){return {owner:this};}}),color=texture('rgba16float'),depth=texture('rgba32float');
  const encoder={beginComputePass(){return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};},copyTextureToTexture:(...a)=>copies.push(a)};
  pass.beginFrame();const common={encoder,color,depth,frame,volume:createLocalFogVolume({center:[1e9,0,0]}),sourceRadiance:[.1,.13,.15]};
  assert.throws(()=>pass.encode({...common,view:view(),frame:{...frame,fov:NaN},viewport:{x:0,y:0,width:32,height:32}}),/field of view/);
  assert.equal(textures.length,0);assert.equal(buffers.length,0);assert.equal(writes.length,0);
  pass.encode({...common,view:view('left'),viewport:{x:0,y:0,width:32,height:32}});
  pass.encode({...common,view:view('right',.032),viewport:{x:32,y:0,width:32,height:32}});
  assert.notEqual(writes[0].b,writes[1].b);assert.equal(copies.length,2);assert.deepEqual(copies[1][0].origin,[32,0,0]);assert.deepEqual(copies[1][2],[32,32]);
  assert.equal(groups[0].layout.entries[2].texture.sampleType,'unfilterable-float');
  const code=createLocalFogComposeWGSL();assert.match(code,/color\.rgb\*transmission\+frame.source.rgb\*\(1.0-transmission\)\+scatter,color.a/);
  assert.match(code,/frame.rect.xy\+gid.xy/);assert.doesNotMatch(code,/textureSample|displayTransfer|toneMap/);
  assert.throws(()=>pass.beginFrame(),/submitted or discarded/);
  await assert.rejects(pass.dispose(),/Discard local fog encoder/);
  await pass.afterSubmit(encoder);
  fence=Promise.reject(Error('fence failure'));await assert.rejects(pass.dispose(),/fence failure/);assert.ok(buffers.every(b=>b.dead===0)&&textures.every(t=>t.dead===0));
  fence=Promise.resolve();await pass.dispose();assert.ok(buffers.every(b=>b.dead===1)&&textures.every(t=>t.dead===1));
});

test('fog resizing retains unsubmitted scratch and releases it only after submit or discard',async()=>{
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{UNIFORM:64,COPY_DST:8},GPUTextureUsage:{STORAGE_BINDING:8,COPY_SRC:1}});
  let finish,fenceCalls=0;const fence=new Promise(resolve=>{finish=resolve;}),textures=[];
  const device={queue:{writeBuffer(){},onSubmittedWorkDone:()=>{fenceCalls++;return fence;}},
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
    createComputePipelineAsync:async d=>({getBindGroupLayout:()=>d.layout.bindGroupLayouts[0]}),createBindGroup:d=>d,
    createBuffer:d=>({...d,destroy(){}}),
    createTexture:d=>{const texture={...d,width:d.size[0],height:d.size[1],dead:0,createView(){return{};},destroy(){this.dead++;}};textures.push(texture);return texture;}};
  const fog=await createWebGPULocalFog(device);
  const encoder=()=>({beginComputePass:()=>({setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}}),copyTextureToTexture(){}});
  const first=encoder(),common={view:view(),frame,volume:createLocalFogVolume(),sourceRadiance:[.1,.1,.1]};
  const encode=(e,size)=>fog.encode({...common,encoder:e,viewport:{x:0,y:0,width:size,height:size},
    color:{width:size,height:size,format:'rgba16float',createView:()=>({})},depth:{width:size,height:size,format:'rgba32float',createView:()=>({})}});
  fog.beginFrame();encode(first,8);encode(first,16);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fenceCalls,0,'No retirement fence may be requested before submit/discard');
  assert.equal(textures[0].dead,0,'No queue fence can release an unsubmitted texture');
  assert.throws(()=>fog.afterSubmit(encoder()),/mismatch/);
  const submitted=fog.afterSubmit(first);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(fenceCalls,1);assert.equal(textures[0].dead,0);
  finish();await submitted;assert.equal(textures[0].dead,1);assert.equal(textures[1].dead,0);
  fog.beginFrame();const second=encoder();encode(second,32);
  assert.throws(()=>fog.discard(first),/mismatch/);
  fog.discard(second);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(textures[1].dead,1);assert.equal(textures[2].dead,0);
  await fog.dispose();assert.ok(textures.every(t=>t.dead===1));
});

test('forest hierarchy ranges QA flag is default-off and requires explicit URL or inject', () => {
  const prev = globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__;
  try {
    delete globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__;
    assert.equal(forestHierarchyRangesQaEnabled({ search: '' }), false);
    assert.equal(forestHierarchyRangesQaEnabled({ search: '?scene=forest' }), false);
    assert.equal(forestHierarchyRangesQaEnabled({ search: '?forestHierarchyRanges=0' }), false);
    assert.equal(forestHierarchyRangesQaEnabled({ search: '?forestHierarchyRanges=1' }), true);
    assert.equal(forestHierarchyRangesQaEnabled({ injected: true, search: '' }), true);
    assert.equal(forestHierarchyRangesQaEnabled({ injected: false, search: '?forestHierarchyRanges=1' }), false);
    globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__ = true;
    assert.equal(forestHierarchyRangesQaEnabled({ search: '' }), true);
  } finally {
    if (prev === undefined) delete globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__;
    else globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__ = prev;
  }
});

test('flag-off static forest draws omit drawRanges (full color default)', () => {
  const ground = { id: 'ground' }, trees = { id: 'trees' };
  const layer = createStaticWorldLayer({
    meshes: [ground, trees],
    anchor: [1e9, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    makeViewProjection: () => new Float32Array(16),
  });
  const capture = layer.captureFrame();
  const draws = capture.createForView(view(), frame);
  assert.equal(draws.length, 2);
  assert.equal(draws[0].drawRanges, undefined);
  assert.equal(draws[1].drawRanges, undefined);
  capture.discard();
  layer.dispose();
});

function toyHierarchyLayer(maxRanges) {
  const positions = new Float32Array([
    -0.2, 0, 0.4, 0.2, 0, 0.4, 0, 1, 0.4,
    -0.2, 0, 0.6, 0.2, 0, 0.6, 0, 1, 0.6,
    5, 0, 0.5, 5.2, 0, 0.5, 5.1, 1, 0.5,
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const trees = [
    { east: 0, north: -0.4, height: 1, radius: 0.25, groundHeight: 0, indexStart: 0, indexCount: 3 },
    { east: 0, north: -0.6, height: 1, radius: 0.25, groundHeight: 0, indexStart: 3, indexCount: 3 },
    { east: 5.1, north: -0.5, height: 1, radius: 0.25, groundHeight: 0, indexStart: 6, indexCount: 3 },
  ];
  const units = buildForestVisibleUnits({
    mesh: { positions, indices }, trees, boundsMode: 'authored',
  });
  const hierarchy = buildForestVisibleHierarchy(units, { maxLeafUnits: 1 });
  const ground = { id: 'ground' }, forestMesh = { id: 'forest' };
  const layer = createStaticWorldLayer({
    meshes: [ground, forestMesh],
    anchor: [0, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    forestVisible: {
      hierarchy,
      scratch: createForestVisibilityScratch(hierarchy),
      forestMesh,
      maxRanges,
    },
    makeViewProjection: () => new Float32Array([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    ]),
  });
  return { layer, ground, forestMesh, hierarchy };
}

test('flag-on hierarchy attaches per-view forest drawRanges; ground stays full; stereo/motion ok', () => {
  const { layer, ground, forestMesh } = toyHierarchyLayer();
  const local = (id = 'mono', x = 0) => ({
    viewId: id,
    renderOrigin: { x: 0, y: 0, z: 0 },
    camPos: { x, y: 0, z: 0 },
    camRight: { x: 1, y: 0, z: 0 },
    camUp: { x: 0, y: 1, z: 0 },
    camForward: { x: 0, y: 0, z: 1 },
  });
  const a = layer.captureFrame();
  const mono = a.createForView(local(), frame);
  assert.equal(mono[0].mesh, ground);
  assert.equal(mono[0].drawRanges, undefined);
  assert.equal(mono[1].mesh, forestMesh);
  assert.ok(Array.isArray(mono[1].drawRanges));
  assert.ok(mono[1].drawRanges.length >= 1);
  assert.equal(mono[1].frame[98], 0);
  a.commit();
  const b = layer.captureFrame();
  const again = b.createForView(local(), frame);
  assert.equal(again[1].frame[98], 1);
  const right = b.createForView(local('right', 0.032), frame);
  assert.equal(right[1].frame[98], 0);
  assert.ok(Array.isArray(right[1].drawRanges));
  assert.notEqual(right[1].frame, again[1].frame);
  b.discard();
  layer.dispose();
  assert.throws(() => layer.captureFrame(), /disposed/);
});

test('forest-world keeps full shadow prep and only gates color hierarchy behind QA', () => {
  const src = readFileSync(new URL('../env/browser/forest-world.mjs', import.meta.url), 'utf8');
  assert.match(src, /prepareStaticSunShadows\(\[ground, mesh\]/);
  assert.match(src, /forestHierarchyRangesQaEnabled/);
  assert.match(src, /forestHierarchyRanges'\) === '1'/);
  assert.doesNotMatch(src, /prepareStaticSunShadows\([^\)]*drawRanges/);
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const drawStart = rhi.indexOf('drawRigidSurfaces(draws,viewport,view){');
  const drawEnd = rhi.indexOf('drawRocketPlume(', drawStart);
  const drawBody = rhi.slice(drawStart, drawEnd);
  assert.match(drawBody, /drawRanges/);
  assert.match(drawBody, /packet\.drawRanges=draws\[i\]\.drawRanges/);
  const shadowStart = rhi.indexOf('async prepareStaticSunShadows(');
  const shadowEnd = rhi.indexOf('async prepareForestGrass(', shadowStart);
  assert.doesNotMatch(rhi.slice(shadowStart, shadowEnd), /drawRanges/);
  const presenter = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
  assert.match(presenter, /drawRanges/);
});
