import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createForestGround} from '../engine/game/forest-ground.mjs';
import {createForestGrassInstances,FOREST_GRASS_POLICY as P} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassPass} from '../rhi/forest-grass-pass.mjs';
import {createForestGrassWGSL,createForestGrassBladeMesh} from '../shaders/webgpu/forest-grass.mjs';

const context=vm.createContext({window:{}});
for(const file of ['world','terrain/runtime-patch'])vm.runInContext(readFileSync(new URL(`../engine/${file}.js`,import.meta.url),'utf8'),context);
const ground=createForestGround({apis:context.window,body:{center:{x:1e12,y:0,z:0},radius:6371000},anchor:{lat:0,lon:0,height:0},
 frame:{origin:{x:1e12,y:0,z:6371000},east:{x:1,y:0,z:0},up:{x:0,y:0,z:1},north:{x:0,y:1,z:0}},tuftCount:0});
const options={cameraLocal:[0,2,0],forwardLocal:[0,0,1],fovRadians:Math.PI/2};
const select=(layer,change={})=>{layer.beginFrame();return layer.select({...options,...change});};
function instances(){return createForestGrassInstances({patch:ground.patch,enabled:true});}
function mockDevice(){
 const buffers=[],writes=[],descriptors=[],textures=[];let fence=Promise.resolve(),lose;
 const device={lost:new Promise(resolve=>{lose=resolve;}),limits:{maxBufferSize:268435456},queue:{writeBuffer:(buffer,offset,value)=>writes.push({buffer,value:value.slice()}),onSubmittedWorkDone:()=>fence},
  createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
  createShaderModule:d=>({getCompilationInfo:async()=>({messages:[]}),...d}),
  createRenderPipelineAsync:async d=>(descriptors.push(d),d),
  createBuffer:d=>{const b={...d,dead:0,destroy(){this.dead++;}};buffers.push(b);return b;},
  createTexture:d=>{const t={...d,dead:0,destroy(){this.dead++;},createView(){return {texture:this};}};textures.push(t);return t;}};
 return {device,buffers,writes,descriptors,textures,lose:()=>lose({reason:'destroyed'}),setFence:p=>{fence=p;}};
}
function encoder(){
 const draws=[],groups=[],passes=[];
 return {draws,groups,passes,beginRenderPass(d){passes.push(d);return {setPipeline(){},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},
  setBindGroup:(i,g)=>groups.push([i,g]),drawIndexed:(...args)=>draws.push(args),end(){}};}};
}
function resources(viewSlot=0){
 const frame=new Float32Array(104);for(const start of [0,16,32,64,80])for(let i=0;i<4;i++)frame[start+i*5]=1;
 frame.set([64,32,1,0],96);
 return {viewSlot,frame,viewport:{x:viewSlot*64,y:0,width:64,height:32},colorView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{},colorMap:{},sampler:{}};
}

test('OFF creates no tiles, queries, pipelines or buffers; forest must opt in explicitly',async()=>{
 let calls=0;const layer=createForestGrassInstances({patch:{queryLocal(){calls++;return {height:0};}}});
 assert.equal(layer.select(options).instances,0);assert.equal(calls,0);
 const mock=mockDevice(),pass=createForestGrassPass(mock.device);
 assert.equal(await pass.prepare(),false);assert.equal(mock.buffers.length,0);assert.equal(mock.descriptors.length,0);assert.equal(mock.textures.length,0);
 await pass.dispose();layer.dispose();
});

test('actual shared triangle patch supplies every base height with local F32 positions',()=>{
 const layer=instances(),selection=select(layer);
 assert.equal(selection.builtTiles,2);assert.equal(selection.tiles.length,2);assert.equal(selection.instances,1536);
 for(const {tile}of selection.tiles){
  assert.ok(tile.data instanceof Float32Array);assert.equal(tile.data.byteLength,P.instancesPerTile*P.instanceBytes);
  for(let i=0;i<tile.count;i++){
   const x=tile.origin[0]+tile.data[i*8],z=tile.origin[2]+tile.data[i*8+2];
   const height=ground.patch.queryLocal(x,z).height;
   assert.ok(Math.abs(tile.data[i*8+1]-height)<1e-6);
   assert.ok(tile.data[i*8]>=0&&tile.data[i*8]<P.tileMeters);
   assert.ok(tile.data[i*8+2]>=0&&tile.data[i*8+2]<P.tileMeters);
  }
 }
 layer.dispose();
});

test('height-only shared terrain query preserves exact triangle heights without normal work',()=>{
 for(let i=0;i<1024;i++){
  const x=(i%32)*7.49-119.84,z=Math.floor(i/32)*7.49-119.84;
  assert.equal(ground.patch.queryHeightLocal(x,z),ground.patch.queryLocal(x,z)?.height??null);
 }
 for(const p of [[-120,-120],[120,120],[0,0],[2,2],[0.5,1.5],[1000,1000]])
  assert.equal(ground.patch.queryHeightLocal(...p),ground.patch.queryLocal(...p)?.height??null);
 let calls=0;const layer=createForestGrassInstances({enabled:true,patch:{queryLocal(){assert.fail('Unneeded normal query');},queryHeightLocal(){calls++;return .25;}}});
 layer.beginFrame();assert.equal(layer.select(options).builtTiles,2);assert.equal(calls,1536);layer.dispose();
});

test('tile identity and positions persist across 5m boundaries, tile boundaries, cache warmup and independent owners',()=>{
 const a=instances(),b=instances(),saved=new Map();
 for(let i=0;i<20;i++)for(const {tile}of select(a).tiles)saved.set(tile.key,{tile,bytes:tile.data.slice()});
 for(const cameraLocal of [[4.99,2,0],[5.01,2,0],[7.99,2,0],[8.01,2,0],[15.99,2,0],[16.01,2,0]]){
  let shared=0;for(const {tile}of select(a,{cameraLocal}).tiles){const prior=saved.get(tile.key);if(prior){shared++;assert.equal(tile,prior.tile);assert.deepEqual(tile.data,prior.bytes);}}
  assert.ok(shared>0);
 }
 const other=select(b);
 for(const {tile}of other.tiles)assert.deepEqual(tile.data,saved.get(tile.key).bytes);
 // Travel beyond cache capacity, then regenerate the original world tiles.
 for(const x of [-80,80,-80,80])for(let i=0;i<40;i++)select(a,{cameraLocal:[x,2,0]});
 let regenerated;
 for(let i=0;i<30;i++)regenerated=select(a);
 for(const {tile}of regenerated.tiles)if(saved.has(tile.key)){
  assert.equal(tile.domain,saved.get(tile.key).tile.domain);assert.deepEqual(tile.data,saved.get(tile.key).bytes);
 }
 a.dispose();b.dispose();
});

test('visibility, draw, triangle, memory and shared per-frame build budgets bound work',()=>{
 const a=instances();let built=0;
 for(let i=0;i<70;i++){
  a.beginFrame();const first=a.select(options),second=a.select({...options,cameraLocal:[.032,2,0]});
  assert.ok(first.builtTiles+second.builtTiles<=2);built+=first.builtTiles+second.builtTiles;
  for(const result of [first,second]){
   assert.ok(result.tiles.length<=P.maxDraws);assert.ok(result.instances<=32768);assert.ok(result.triangles<=65536&&result.triangles<80000);
   assert.ok(result.residentBytes<=96*768*32);
   for(const {tile}of result.tiles)assert.ok(Math.hypot(tile.origin[0],tile.origin[2])<P.farMeters+Math.SQRT2*P.tileMeters);
  }
 }
 assert.ok(built>2);assert.equal(select(a).builtTiles,0,'Stationary warm view must not rebuild');
 assert.equal(select(a,{visibilityMeters:0}).instances,0);
 assert.equal(select(a,{cameraLocal:[1000,2,1000]}).instances,0);
 assert.equal(select(a,{cameraLocal:[0,300,0]}).instances,0);
 assert.equal(select(a,{isVisible:()=>false}).instances,0);
 a.dispose();
});

test('crossed blade shader borrows exact Pro MRT/ABI and shared direct-only Sun receiver',()=>{
 const mesh=createForestGrassBladeMesh(),code=createForestGrassWGSL();
 assert.equal(mesh.indices.length/3,2);assert.equal(mesh.vertices.byteLength,192);
 assert.ok(code.includes('ProOutput'));
 for(const text of ['out.hit=vec4f(normal,distance)','out.material=vec4f(motion,80.0,','log2(1.0+distance)',
  'staticSunVisibility(input.position)','frame.ambient.rgb','previousFade'])assert.ok(code.includes(text),text);
 assert.doesNotMatch(createForestGrassWGSL({staticSunShadows:false}),/staticSunReceiver/);
 assert.match(code,/pow\(1.0-input.shape.w,8.0\)/);assert.match(code,/@builtin\(front_facing\)/);
});

test('instanced indexed pass owns distinct view slots and preserves borrowed resources/matrix history',async()=>{
 const mock=mockDevice(),pass=createForestGrassPass(mock.device,{enabled:true}),layer=instances(),selection=select(layer);
 await pass.prepare();const descriptor=mock.descriptors[0];
 assert.deepEqual(descriptor.fragment.targets.map(t=>t.format),['rgba16float','rgba32float','rgba16float']);
 assert.equal(descriptor.vertex.buffers[1].stepMode,'instance');assert.equal(descriptor.primitive.cullMode,'none');
 pass.beginFrame();const enc=encoder(),left=resources(),right=resources(1);right.frame[28]=-.032;right.frame[92]=-.016;
 const original=right.frame.slice();pass.encode(enc,selection,left);pass.encode(enc,selection,right);
 assert.deepEqual(right.frame,original);assert.equal(enc.draws.length,4);
 assert.ok(enc.draws.every(d=>d[0]===6&&d[1]===P.instancesPerTile));
 const frameWrites=mock.writes.filter(w=>w.buffer.label==='forest-grass-view-frame');
 assert.equal(new Set(frameWrites.map(w=>w.buffer)).size,2,'one immutable buffer per sibling view');
 assert.equal(frameWrites.length,2,'one bulk matrix upload per view');
 assert.equal(pass.stats().uniformStride,512);
 const origin=selection.tiles[0].tile.origin;
 assert.equal(frameWrites[1].value[28],Math.fround(original[28]+origin[0]));
 assert.equal(frameWrites[1].value[92],Math.fround(original[92]+origin[0]));
 assert.equal(frameWrites[1].value.length,selection.tiles.length*128);
 assert.throws(()=>pass.encode(enc,selection,right),/slot/);assert.throws(()=>pass.beginFrame(),/Submit\/discard/);
 await assert.rejects(pass.dispose(),/Discard/);
 assert.equal(mock.writes.filter(w=>w.buffer.label==='forest-grass-instances').length,2,'Sibling view must share uploaded tile data');
 await pass.afterSubmit(enc);assert.equal(pass.stats().pending,false);await pass.dispose();
 assert.ok(mock.buffers.every(b=>b.dead===1));assert.ok(mock.textures.every(t=>t.dead===1));layer.dispose();
});

test('unsubmitted/in-flight tiles cannot be evicted, discard/fences release them safely',async()=>{
 const mock=mockDevice(),pass=createForestGrassPass(mock.device,{enabled:true,maxResidentTiles:2}),layer=instances();
 const first=select(layer),other=select(layer,{cameraLocal:[70,2,0]});await pass.prepare();
 pass.beginFrame();const a=encoder();pass.encode(a,first,resources());
 assert.throws(()=>pass.encode(a,other,resources(1)),/pinned/);
 assert.ok(mock.buffers.filter(b=>b.label==='forest-grass-instances').every(b=>b.dead===0));
 let finish;mock.setFence(new Promise(resolve=>{finish=resolve;}));const pending=pass.afterSubmit(a);assert.equal(pass.afterSubmit(a),pending);
 pass.beginFrame();const b=encoder();assert.throws(()=>pass.encode(b,other,resources()),/pinned/);pass.discard(b);
 finish();await pending;mock.setFence(Promise.resolve());
 pass.beginFrame();const c=encoder();pass.encode(c,other,resources());assert.ok(mock.buffers.some(b=>b.label==='forest-grass-instances'&&b.dead===1));
 pass.discard(c);await pass.dispose();assert.ok(mock.buffers.every(b=>b.dead===1));layer.dispose();
});

test('invalid metadata/resources fail before draws and compilation failures latch',async()=>{
 assert.throws(()=>createForestGrassInstances({patch:{}}),/queryLocal/);
 const layer=instances();assert.throws(()=>layer.select(options),/Begin/);
 assert.throws(()=>select(layer,{cameraLocal:[NaN,0,0]}),/Finite/);
 const mock=mockDevice(),pass=createForestGrassPass(mock.device,{enabled:true});await pass.prepare();pass.beginFrame();
 const selection=select(layer),bad=resources();bad.sceneHitView=bad.hitView;const enc=encoder();
 assert.throws(()=>pass.encode(enc,selection,bad),/immutable/);assert.equal(enc.draws.length,0);await pass.dispose();layer.dispose();
 const failed=mockDevice();failed.device.createShaderModule=()=>({getCompilationInfo:async()=>({messages:[{type:'error',message:'synthetic compile failure'}]})});
 const rejected=createForestGrassPass(failed.device,{enabled:true});await assert.rejects(rejected.prepare(),/synthetic compile failure/);
 await assert.rejects(rejected.prepare(),/synthetic compile failure/);await rejected.dispose();
});

test('failed submission fence quarantines live resources until actual device loss',async()=>{
 const mock=mockDevice(),pass=createForestGrassPass(mock.device,{enabled:true}),layer=instances();
 await pass.prepare();pass.beginFrame();const enc=encoder();pass.encode(enc,select(layer),resources());
 mock.setFence(Promise.reject(Error('synthetic fence failure')));
 await assert.rejects(pass.afterSubmit(enc),/fence failure/);
 await assert.rejects(pass.dispose(),/fence failure/);
 assert.ok(mock.buffers.every(b=>b.dead===0));mock.lose();await Promise.resolve();
 assert.ok(mock.buffers.every(b=>b.dead===1));assert.ok(mock.textures.every(t=>t.dead===1));layer.dispose();
});
