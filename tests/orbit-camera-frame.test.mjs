import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');

test('arrow orbit position and view use the same current-frame angles',()=>{
  const start=app.indexOf('  const rotAccel = 480.0;');
  const end=app.indexOf('  const framePacket =',start);
  assert.ok(start>=0&&end>start);
  assert.ok(app.indexOf('  let renderBasis')>start);
  assert.equal(app.includes('const localYawView'),false);
  const ctx=vm.createContext({window:{}});
  for(const name of ['world','camera']){
    vm.runInContext(readFileSync(new URL(`../engine/${name}.js`,import.meta.url),'utf8'),ctx);
  }
  const tools=ctx.window.EngineCamera.createCameraTools({
    math:ctx.window.EngineWorld,
    world:{gravityBody:{},getBodyUp:()=>({x:0,y:1,z:0})},
  });
  Object.assign(ctx,{
    cameraMode:'ball',camYaw:180,camPitch:0,yawVel:0,pitchVel:0,
    yawView:180,pitchView:0,rollView:0,dt:0,keys:{},
    enableHandheld:false,handheldYawOffset:0,handheldPitchOffset:0,
    fovPlusHold:false,fovMinusHold:false,fovVel:0,fov:90,fovSlider:{},
    thirdPerson:true,player:{pos:{x:0,y:2,z:0}},
    playerUp:{x:0,y:1,z:0},viewCamPos:{},PLAYER_INDEX:0,
    orbitalRing:null,playerLightEnabled:false,
    getBallCameraBasis:tools.getBallCameraBasis,
    resolveFollowCameraPosition:(_anchor,desired)=>desired,
    playerCtrl:{
      getThirdPersonRig:()=>({distBack:5,heightOffset:1,minCamDist:1,cameraAnchor:{}}),
      getHeadlampState:()=>({}),
    },
  });
  const frame=new vm.Script(`{${app.slice(start,end)}
    result={forward:renderBasis.forward,yaw:yawView,pitch:pitchView};
  }`);
  for(let i=0;i<600;i++){
    ctx.dt=[1/144,1/60,1/30,0.05,0][i%5];
    ctx.orbitDt=ctx.window.EngineCamera.orbitFrameDt(ctx.dt);
    ctx.keys=i<180?{ArrowLeft:true,ArrowUp:true}
      :i<360?{ArrowRight:true,ArrowDown:true}:{};
    ctx.enableHandheld=i%2===0;
    ctx.handheldYawOffset=0.5;
    ctx.handheldPitchOffset=0.25;
    frame.runInContext(ctx);
    const {forward,yaw,pitch}=ctx.result;
    assert.equal(yaw,ctx.camYaw+(ctx.enableHandheld?0.5:0));
    assert.equal(pitch,ctx.camPitch+(ctx.enableHandheld?0.25:0));
    assert.ok(ctx.camPitch>=-89&&ctx.camPitch<=89);
    if(ctx.camPitch===89)assert.ok(ctx.pitchVel<=0,'upper contact cancels outward velocity');
    if(ctx.camPitch===-89)assert.ok(ctx.pitchVel>=0,'lower contact cancels outward velocity');
    for(const axis of ['x','y','z']){
      const target=ctx.player.pos[axis]+(axis==='y'?1:0);
      assert.ok(Math.abs(ctx.viewCamPos[axis]+forward[axis]*5-target)<1e-10,
        `frame${i}: position/direction disagree on${axis}`);
    }
  }
  ctx.thirdPerson=false;
  ctx.dt=1/60;
  ctx.orbitDt=ctx.dt;
  ctx.keys={ArrowLeft:true};
  frame.runInContext(ctx);
  for(const axis of ['x','y','z'])assert.equal(ctx.viewCamPos[axis],ctx.player.pos[axis]);
  ctx.cameraMode='free';
  ctx.freeCamPos={x:7,y:8,z:9};
  ctx.freeCamForward={x:0,y:0,z:1};
  ctx.freeCamRight={x:1,y:0,z:0};
  ctx.freeCamUp={x:0,y:1,z:0};
  const oldYaw=ctx.camYaw;
  frame.runInContext(ctx);
  assert.equal(ctx.camYaw,oldYaw);
  for(const axis of ['x','y','z']){
    assert.equal(ctx.viewCamPos[axis],ctx.freeCamPos[axis]);
    assert.equal(ctx.result.forward[axis],ctx.freeCamForward[axis]);
  }
});
