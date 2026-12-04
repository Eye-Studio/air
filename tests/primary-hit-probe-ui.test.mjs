import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {setImmediate as tick} from 'node:timers/promises';
const source=readFileSync(new URL('../env/browser/primary-hit-probe-ui.js',import.meta.url),'utf8');

test('actual app context distinguishes reference-datum height from collider clearance',()=>{
 const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 const callback=app.match(/getContext: (\(\) => \{[\s\S]*?\n    \}) \}\);/)?.[1];
 assert.ok(callback);
 const context={ACTIVE_SCENE:'earth',rocketMission:false,rocketPrimaryHitProbe:false,rhi:{getReliefSourceStatus:()=>null},
   sceneMode:'earth',cameraMode:'ball',
   terrainActivation:{status:'ready'},globalReliefPayload:{},viewCamPos:{x:0,y:1010,z:0},
   gravityBody:{center:{x:0,y:0,z:0},radius:1000,spawn:{latDeg:23,lonDeg:0}},
   terrainPatch:{worldToLocal:p=>({x:p.x,y:4,z:p.z}),queryLocal:()=>({height:3.8,normal:{x:0,y:1,z:0}})}};
 const read=vm.runInNewContext(`(${callback})`,context),result=read();
 assert.equal(result.datumAltitude,10);assert.ok(Math.abs(result.terrainClearance-.2)<1e-12);
 assert.equal(result.terrainHeight,3.8);assert.match(result.hostSnapshotScope,/may precede/);
 context.viewCamPos.y=1020;assert.equal(result.cameraWorld.y,1010);
 context.terrainPatch=null;const absent=read();assert.equal(absent.terrainClearance,null);
 assert.equal(absent.terrainHeight,null);assert.equal(absent.terrainLocal,null);
});
function fixture({aborted=false,contextFailure=false}={}){
 const nodes=[],body=[];let resolve,reject,requests=0;
 const pending=new Promise((a,b)=>{resolve=a;reject=b;});
 const document={body:{append(node){body.push(node);}},createElement(){const node=new EventTarget();
  Object.assign(node,{style:{},children:[],disabled:false,append(...children){this.children.push(...children);},
   remove(){const i=body.indexOf(this);if(i>=0)body.splice(i,1);}});nodes.push(node);return node;}};
 const window={},controller=new AbortController();if(aborted)controller.abort();
 vm.runInNewContext(source,{window,document});
 const renderer={getPrimaryHitSnapshot(){requests++;return pending;},getReflectionCompilationStatus:()=>({base:'ready'})};
 window.EnginePrimaryHitProbe.mount({renderer,signal:controller.signal,getContext(){if(contextFailure)throw Error('context failure');return{scene:'earth'};}});
 return {nodes,body,controller,resolve,reject,get requests(){return requests;},button:nodes[1],output:nodes[2]};
}
test('probe is one manual request and exposes bounded JSON then restores button',async()=>{
 const f=fixture();assert.equal(f.requests,0);f.button.dispatchEvent(new Event('click'));f.button.dispatchEvent(new Event('click'));
 assert.equal(f.requests,1);assert.equal(f.button.disabled,true);
 f.resolve({serial:2,stats:{primaryGlass:0}});await tick();
 assert.equal(f.button.disabled,false);const result=JSON.parse(f.output.textContent);
 assert.equal(result.serial,2);assert.equal(result.context.scene,'earth');assert.equal(result.pipelineStatus.base,'ready');
 f.controller.abort();assert.equal(f.body.length,0);
});
test('scene abort removes panel/listener and late map result cannot revive it',async()=>{
 const f=fixture();f.button.dispatchEvent(new Event('click'));const before=f.output.textContent;
 f.controller.abort();assert.equal(f.body.length,0);f.resolve({serial:3});await tick();
 assert.equal(f.output.textContent,before);f.button.dispatchEvent(new Event('click'));assert.equal(f.requests,1);
});
test('rocket stratified primary readback stays bounded and generation-owned',async()=>{
 const window={};vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-primary-readback.js',import.meta.url),'utf8'),
   {window,GPUBufferUsage:{COPY_DST:1,MAP_READ:2},GPUMapMode:{READ:1}});
 const coords=window.EngineWebGPUPrimaryReadback.stratifiedCoords(1097,570);
 assert.equal(coords.length,128);assert.throws(()=>window.EngineWebGPUPrimaryReadback.stratifiedCoords(1,1,65,1),/1\.\.64/);
 const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
 const copies=[],gates=[deferred(),deferred()];let submissions=0;
 const device={createBuffer({size}){const i=copies.length;const buffer={bytes:new Uint8Array(size),mapState:'unmapped',
   mapAsync(){return gates[i].promise.then(()=>{this.mapState='mapped';});},getMappedRange(){return this.bytes.buffer;},
   unmap(){this.mapState='unmapped';},destroy(){}};copies.push(buffer);return buffer;},
   createCommandEncoder(){return{copyTextureToBuffer(src,dst){
     const data=new DataView(dst.buffer.bytes.buffer);
     if(src.texture===source.hit0)data.setFloat32(dst.offset+12,src.origin.x+1,true);
     else data.setUint16(dst.offset+4,0x3c00,true);
   },finish(){return{};}};},
   queue:{submit(){submissions++;}}};
 const source={hit0:{},hit2:{},width:1097,height:570,generation:9};
 let frame={serial:3,width:1097,height:570,generation:9,reliefProfile:{current:'point-pair-v3-v4',requested:'point-pair-v3-v4',state:'ready'}};
 const owner=window.EngineWebGPUPrimaryReadback.create({device,targets:{getPrimaryReadbackTextures:()=>source},
   getFrame:()=>frame,getSchemaProfile:()=>({current:'point-pair-v3-v4',requested:'point-pair-v3-v4',state:'ready'}),
   rocketStratifiedSample:true,isClosed:()=>false});
 const job=owner.request();gates.forEach(g=>g.resolve());const result=await job;
 assert.equal(result.mode,'rocket-stratified-raw');assert.equal(result.stratified.count,128);
 for(const sample of result.stratified.samples){
   const bits=new DataView(new ArrayBuffer(4));bits.setUint32(0,sample.hit0Words[3],true);
   assert.equal(bits.getFloat32(0,true),sample.x+1);assert.equal(sample.flags,0x3c00);
 }
 assert.equal(submissions,1);frame.generation=8;
 await assert.rejects(owner.request(),/generation changed/);
});

test('rocket primary-hit gate activates only on loopback rocket probe',()=>{
 const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 assert.match(app,/const rocketPrimaryHitProbe = primaryHitDiagnostics && rocketMission;/);
 assert.match(app,/rocketPrimaryHitProbe,/);
});

test('pre-aborted scene allocates no UI and rejected/context-failed request unlocks control',async()=>{
 assert.equal(fixture({aborted:true}).nodes.length,0);
 const f=fixture();f.button.dispatchEvent(new Event('click'));f.reject(Error('map failed'));await tick();
 assert.match(f.output.textContent,/map failed/);assert.equal(f.button.disabled,false);f.controller.abort();
 const g=fixture({contextFailure:true});g.button.dispatchEvent(new Event('click'));await tick();
 assert.equal(g.requests,0);assert.match(g.output.textContent,/context failure/);assert.equal(g.button.disabled,false);g.controller.abort();
});
