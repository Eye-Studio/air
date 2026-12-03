import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
function span(start,end){
  const at=source.indexOf(start);assert.ok(at>=0);const stop=source.indexOf(end,at);assert.ok(stop>at);
  return source.slice(at,stop);
}
function fixture(enabled){
  let now=100,reads=0;const order=[],world=enabled?{}:null;
  const context={framePerf:enabled?{}:null,cpuWorldPhases:world,performance:{now(){reads++;assert.ok(enabled,'Disabled profiling read clock');return now;}}};
  return{context,order,world,spend(label,ms){order.push(label);now+=ms;},get reads(){return reads;}};
}
test('actual Rocket and physics host spans preserve calls and never read clocks with profiling off',()=>{
  for(const enabled of [false,true]){
    const f=fixture(enabled);
    Object.assign(f.context,{gravityBody:{g:9.81},gravityK:1,playerSphere:{},precisionQA:false,timeMs:1000,
      rocketWorld:{advance(){f.spend('rocket',5);}}});
    const rocket=span('  const cpuT0 = framePerf ? performance.now() : 0;','  let dt = 0;');
    const context={...f.context};delete context.cpuWorldPhases;
    const measured=vm.runInNewContext(rocket+'\ncpuWorldPhases',context);
    assert.deepEqual(f.order,['rocket']);if(enabled)assert.equal(measured.rocket,5);
    Object.assign(f.context,{ACTIVE_SCENE:'earth',terrainPatch:{},spheres:[{pos:{x:1,y:2,z:3}}],physicsArgs:{},terrainPhysicsInterest:null,
      terrainActivation:{},physicsEngine:{stepPlayer(){f.spend('physics',2);return{};}},
      terrainStream:{constrainMotion(){f.spend('constrain',3);}}});
    vm.runInNewContext(span('  const cpuPhysicsStart =','  if (terrainPatch && terrainActivation.colliderOwnership'),f.context);
    assert.deepEqual(f.order,['rocket','physics','constrain']);if(enabled)assert.equal(f.world.physics,5);else assert.equal(f.reads,0);
  }
});
test('actual imagery span measures synchronous sample/update only, without changing publication arguments',()=>{
  for(const enabled of [false,true]){
    const f=fixture(enabled);let args;
    Object.assign(f.context,{bmngImageryHandoffQA:false,viewCamPos:{},renderBasis:{},gravityBody:{},fov:70,canvas:{width:1024,height:640},renderHeight:320,
      planetViewRayQuery:null,timeMs:1000,planetViewInterest:{lat:10,lon:20,distance:100},
      planetImageryViewSampler:{sample(){f.spend('sample',2);return null;}},planetImagery:{update(value){args=value;f.spend('update',3);}}});
    vm.runInNewContext(span('  if (planetImagery) {\n    const cpuImageryStart','  updateTerrainRetryButton();'),f.context);
    assert.deepEqual(f.order,['sample','update']);assert.equal(args.latitude,10);assert.equal(args.longitude,20);
    assert.equal(args.height,100);assert.equal(args.allowDetail,false);
    if(enabled)assert.equal(f.world.imagery,5);else assert.equal(f.reads,0);
  }
});
test('actual camera relief span keeps view query/request/publication order with profiling off and on',()=>{
  for(const enabled of [false,true]){
    const f=fixture(enabled),surface={};
    Object.assign(f.context,{globalReliefPayload:surface,planetViewSurface:surface,planetViewRayQuery:null,planetImagery:null,
      viewCamPos:{},renderBasis:{forward:{}},gravityBody:{geodeticModel:'wgs84'},fov:70,renderHeight:320,rhi:{},timeMs:1000,
      planetViewInterestSampler:{sample(){f.spend('interest',2);return{lat:10,lon:20,distance:30};}},
      window:{EngineWorld:{surfaceViewInterest(){f.spend('interest',2);return{lat:10,lon:20,distance:30};}}},
      planetCameraRelief:{viewSurface:()=>surface,request(){f.spend('request',1);},publish(){f.spend('publish',2);return false;}}});
    vm.runInNewContext(span('  const cpuCameraReliefStart =','  const framePacket = window.EngineFramePacket.createFramePacket();'),f.context);
    assert.deepEqual(f.order,['interest','request','publish']);if(enabled)assert.equal(f.world['camera-relief'],5);else assert.equal(f.reads,0);
  }
});
test('context records the active RHI status and actual target/view data, not the QA v3 preset',()=>{
  const note=span('    const reliefStatus = rhi.getReliefSourceStatus?.();','      totalMs: cpuEnd - cpuT0,');
  assert.ok(note.includes('reliefCurrent: reliefStatus?.current'));assert.ok(note.includes('viewReliefSchema:'));
  assert.ok(note.includes('stereo: presentedViews.length > 1'));assert.ok(note.includes('renderWidth, renderHeight'));
  assert.doesNotMatch(note,/single-point-v3|512|320/);
});
test('diagnostic panel stays bounded and its wheel does not bubble into game controls',()=>{
  let element,listener;
  const document={visibilityState:'visible',hasFocus:()=>true,body:{appendChild(){}},createElement(){
    element={style:{},setAttribute(){},remove(){},addEventListener(type,handler,options){assert.equal(type,'wheel');assert.equal(options.passive,true);listener=handler;}};
    return element;
  }};
  const window={};vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),{window,document});
  assert.equal(window.EngineFramePerf.snapshotActive(),null);assert.equal(element,undefined);
  const owner=window.EngineFramePerf.createFramePerfSession();owner.noteRaf(10,document);
  assert.match(element.style.cssText,/max-height:60vh/);assert.match(element.style.cssText,/overflow:auto/);
  assert.match(element.style.cssText,/pointer-events:auto/);
  let stopped=0;listener({stopPropagation(){stopped++;}});assert.equal(stopped,1);
  owner.dispose();
});
