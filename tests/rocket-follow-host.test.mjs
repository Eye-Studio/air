import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const host=readFileSync(new URL('../env/browser/rocket-world.mjs',import.meta.url),'utf8');

function cameraToggle(rocket=true){
  let click,following=false;
  const context={cameraMode:'free',
    listenScene:(target,...args)=>target.addEventListener(...args),
    cameraModeToggle:{textContent:'',classList:{toggle(){}},addEventListener(type,fn){assert.equal(type,'click');click=fn;}},
    rocketWorld:rocket?{isFollowing:()=>following,setFollowing(value){following=value;context.updateCameraModeToggle();}}:null,
    freeCamPos:{x:0,y:0,z:0},viewCamPos:{x:10,y:20,z:30},freeCamVel:{x:1,y:2,z:3},
    camYaw:0,camPitch:0,yawVel:1,pitchVel:1,rollVel:1,setFreeCameraBasisFromAngles(){},
    lastRayCamState:{},forceResetAccumulation:false};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('function updateCameraModeToggle()'),source.indexOf('let fovMinusHold')),context);
  return {context,click:()=>click(),isFollowing:()=>following};
}

test('rocket camera button cycles free -> follow -> astronaut -> free',()=>{
  const c=cameraToggle();
  c.click();assert.equal(c.isFollowing(),true);assert.equal(c.context.cameraMode,'free');assert.equal(c.context.cameraModeToggle.textContent,'За ракетой');
  c.click();assert.equal(c.isFollowing(),false);assert.equal(c.context.cameraMode,'ball');
  c.click();assert.equal(c.context.cameraMode,'free');assert.equal(c.context.cameraModeToggle.textContent,'Free view');
  assert.deepEqual({...c.context.freeCamPos},{x:10,y:20,z:30});
});

test('other scenes keep their existing two camera modes',()=>{
  const c=cameraToggle(false);c.click();assert.equal(c.context.cameraMode,'ball');c.click();assert.equal(c.context.cameraMode,'free');
});

test('rocket follow publishes position before listener/autofocus/frame creation and keeps free-camera exit pose',()=>{
  const start=source.indexOf('const rocketFollowView =');
  const end=source.indexOf('const headlamp =',start);
  assert.ok(start>0&&end>start);
  const context={cameraMode:'free',renderBasis:{},rocketWorld:{followView(){return {position:{x:1e12+1,y:7e6+40,z:100}};}},viewCamPos:{},freeCamPos:{}};
  vm.runInNewContext(source.slice(start,end),context);
  assert.deepEqual(context.viewCamPos,context.freeCamPos);
  assert.equal(context.viewCamPos.x,1e12+1);
  assert.ok(end<source.indexOf('framePacket.audio.listener =',start));
  assert.match(source,/if \(!input\.pressed \|\| rocketWorld\?\.isFollowing\(\)\) continue/);
  assert.match(host,/session\.snapshot\(\)\.frame\.vehicle\.snapshot/);
  assert.match(host,/follow\.setAttribute\('aria-pressed',String\(value\)\)/);
  assert.match(host,/distance\.disabled=!value/);
});
