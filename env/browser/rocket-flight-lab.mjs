import {Matrix4,Vector3} from 'three';
import {createRocketFlightRuntime} from '../../engine/game/rocket-flight-runtime.mjs';
import {rocketModelFromFlight} from '../../engine/game/rocket-render-frame.mjs';
import {createRigidSurfacePass} from '../../rhi/rigid-surface-pass.mjs';
import {createRocketPlumePass} from '../../rhi/rocket-plume-pass.mjs';
import {createRocketPlumeState} from '../../engine/effects/rocket-plume-state.mjs';

/** Experimental host: real shared physics/mesh. Not an alternate production game renderer. */
export async function bootRocketFlightLab(document,{RocketFlight}) {
  const canvas=document.querySelector('canvas'),status=document.querySelector('#status');
  const controller=new AbortController(),keys=new Set(),errors=[];
  let device,context,pass,plumePass,rocketTexture,groundTexture,depth,runtime,raf=0,disposed=false,stopping=null;
  let running=false,last=null,frameBusy=false,accepted=null,pausedReason=null;
  const radius=6371000,initialHeight=25;
  const plume=createRocketPlumeState({nominalThrustN:5500000,nozzles:[[0,-22.5,0],[3.5,-22.5,0],[-3.5,-22.5,0],[0,-22.5,3.5],[0,-22.5,-3.5]]});
  async function stop(){
    if(stopping)return stopping;disposed=true;running=false;cancelAnimationFrame(raf);controller.abort();keys.clear();
    stopping=(async()=>{
      try{await device?.queue.onSubmittedWorkDone();}
      finally{runtime?.dispose();plume.clear();plumePass?.dispose();pass?.dispose();rocketTexture?.destroy();groundTexture?.destroy();depth?.destroy();context?.unconfigure();device?.destroy();}
    })();return stopping;
  }
  window.addEventListener('pagehide',()=>{void stop();},{signal:controller.signal,once:true});
  const live=()=>{if(disposed)throw new DOMException('Rocket flight lab closed','AbortError');};
  try{
    runtime=createRocketFlightRuntime({RocketFlight,body:[radius,3.986004418e14,1.225,8500,120000],
      state:[0,radius+initialHeight,0,0,0,0,0,1,0,8000,0],
      components:[1,25000,200000,5500000,310,1],aerodynamics:[1,.3,15],
      orientation:{forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}}});
    accepted=runtime.snapshot();
    const adapter=await navigator.gpu.requestAdapter();live();if(!adapter)throw Error('WebGPU adapter unavailable');
    const createdDevice=await adapter.requestDevice();if(disposed){createdDevice.destroy();live();}device=createdDevice;
    device.addEventListener('uncapturederror',event=>{errors.push(event.error.message);running=false;});
    context=canvas.getContext('webgpu');const format=navigator.gpu.getPreferredCanvasFormat();context.configure({device,format,alphaMode:'opaque'});
    const response=await fetch('../.air-agents/rocket-rigid-source-units-20261025.json',{signal:controller.signal});if(!response.ok)throw Error(`mesh ${response.status}`);
    const packet=await response.json();live();
    // Explicit authored lab dimensions (~50m), not an inferred FBX unit calibration.
    const mesh={...packet.meshes[0],positions:packet.meshes[0].positions.map(v=>v*.5)};
    const imageResponse=await fetch('../assets/models/rocket/tripo_convert_c9d6735d-f4d1-4d25-98e6-b77bcef4dc24.fbm/tripo_rgb_d6b63b7f-db68-45e3-a299-1317a5c57829.png',{signal:controller.signal});
    if(!imageResponse.ok)throw Error(`atlas ${imageResponse.status}`);
    const bitmap=await createImageBitmap(await imageResponse.blob(),{premultiplyAlpha:'none',colorSpaceConversion:'none'});
    if(disposed){bitmap.close();live();}
    rocketTexture=device.createTexture({size:[bitmap.width,bitmap.height],format:'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT});
    device.queue.copyExternalImageToTexture({source:bitmap,flipY:packet.materials[0].textures.map.flipY},{texture:rocketTexture},[bitmap.width,bitmap.height]);bitmap.close();
    groundTexture=device.createTexture({size:[1,1],format:'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    device.queue.writeTexture({texture:groundTexture},new Uint8Array([90,101,69,255]),{bytesPerRow:4},[1,1]);
    depth=device.createTexture({size:[canvas.width,canvas.height],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT});
    const compileStart=performance.now(),createdPass=await createRigidSurfacePass(device,{format});
    if(disposed){createdPass.dispose();live();}pass=createdPass;const compileMs=performance.now()-compileStart;
    const plumeCompileStart=performance.now(),createdPlume=await createRocketPlumePass(device,{format});
    if(disposed){createdPlume.dispose();live();}plumePass=createdPlume;const plumeCompileMs=performance.now()-plumeCompileStart;
    const sampler=device.createSampler({magFilter:'linear',minFilter:'linear'});
    const rocket=pass.upload(mesh,rocketTexture.createView(),sampler);
    const ground=pass.upload({positions:[-10000,0,-10000,-10000,0,10000,10000,0,10000,10000,0,-10000],normals:[0,1,0,0,1,0,0,1,0,0,1,0],uvs:[0,0,0,1,1,1,1,0],indices:[0,1,2,0,2,3]},groundTexture.createView(),sampler);
    canvas.tabIndex=0;
    const controls=()=>({pitch:Number(keys.has('ArrowUp'))-Number(keys.has('ArrowDown')),
      yaw:Number(keys.has('ArrowLeft'))-Number(keys.has('ArrowRight')),
      throttle:keys.has('Space')?1:Number(document.querySelector('#throttle').value)});
    function simulate(seconds){
      const previousTime=accepted.timeSeconds;accepted=runtime.advance(seconds,controls());
      plume.advance(accepted.timeSeconds-previousTime,{snapshot:accepted.vehicle.snapshot,attitude:accepted.attitude,groundRadius:radius});
    }
    document.querySelector('#run').addEventListener('click',()=>{running=!running;pausedReason=null;last=null;canvas.focus({preventScroll:true});},{signal:controller.signal});
    document.querySelector('#step').addEventListener('click',()=>{
      running=false;pausedReason='manual step';last=null;
      try{for(let i=0;i<4;i++)simulate(.25);}
      catch(error){status.textContent=`FAIL ${error.stack}`;console.error(error);void stop();}
    },{signal:controller.signal});
    document.querySelector('#cutoff').addEventListener('click',()=>{document.querySelector('#throttle').value='0';keys.delete('Space');},{signal:controller.signal});
    const controlKeys=new Set(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space']);
    document.addEventListener('keydown',event=>{
      if(event.target.matches('input,select,textarea')||event.target.isContentEditable)return;
      if(controlKeys.has(event.code)){event.preventDefault();keys.add(event.code);}
    },{signal:controller.signal});
    document.addEventListener('keyup',event=>keys.delete(event.code),{signal:controller.signal});
    window.addEventListener('blur',()=>{keys.clear();last=null;running=false;},{signal:controller.signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden){running=false;last=null;keys.clear();}},{signal:controller.signal});
    async function tick(now){
      if(disposed||frameBusy)return;frameBusy=true;
      try{
        const dt=last===null?0:(now-last)/1000;last=now;
        if(running&&dt>.25){running=false;last=null;pausedReason='browser frame stalled >250ms; use manual step for background QA';}
        if(running)simulate(dt);
        const snapshot=accepted.vehicle.snapshot;
        if(snapshot[15]<22.5){running=false;throw Error('Ground contact reached; Jolt launch contacts not integrated yet');}
        const angle=Number(document.querySelector('#angle').value)*Math.PI/180;
        const camera=new Vector3(Math.sin(angle)*95,25,Math.cos(angle)*95);
        const cameraWorld=new Matrix4().lookAt(camera,new Vector3(0,2,0),new Vector3(0,1,0));cameraWorld.setPosition(camera);
        const projection=new Matrix4().makePerspective(-.08*canvas.width/canvas.height,.08*canvas.width/canvas.height,.08,-.08,.2,100000);
        projection.premultiply(new Matrix4().set(1,0,0,0,0,1,0,0,0,0,.5,.5,0,0,0,1)).multiply(cameraWorld.clone().invert());
        const frame=new Float32Array(64);frame.set(projection.elements,0);
        frame.set([...camera.toArray(),0],48);frame.set([.5,.7,1,.65],52);frame.set([3,2.9,2.8,0],56);frame.set([.15,.18,.23,0],60);
        const groundModel=new Matrix4().makeTranslation(-snapshot[1],radius-snapshot[2],-snapshot[3]);frame.set(groundModel.elements,16);frame.set(new Matrix4().elements,32);
        device.pushErrorScope('validation');
        const encoder=device.createCommandEncoder(),colorView=context.getCurrentTexture().createView(),depthView=depth.createView();
        pass.encode(encoder,ground,{colorView,depthView,frame,clearColor:{r:.12,g:.23,b:.37,a:1}});
        const model=rocketModelFromFlight(snapshot,accepted.attitude,{x:snapshot[1],y:snapshot[2],z:snapshot[3]},{x:0,y:22.5,z:0});frame.set(model,16);frame.set(model,32);
        pass.encode(encoder,rocket,{colorView,depthView,frame});
        const cameraElements=cameraWorld.elements;
        const particles=plume.particles([...snapshot.slice(1,4)]);
        plumePass.beginFrame();plumePass.encode(encoder,{colorView,depthView,viewProjection:frame.slice(0,16),
          cameraRight:cameraElements.slice(0,3),cameraUp:cameraElements.slice(4,7),
          particles});
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();if(disposed)return;
        const error=await device.popErrorScope();if(error)throw Error(error.message);
        document.querySelector('#run').textContent=running?'Пауза':'Старт / продолжить';
        status.textContent=JSON.stringify({time:accepted.timeSeconds,altitude:snapshot[15],speed:Math.hypot(...snapshot.slice(4,7)),fuel:accepted.vehicle.components[2],thrust:snapshot[11],flame:snapshot[13]===1,smokeDensity:snapshot[14],particles:particles.length,safeOrbit:snapshot[19]===1,running,pausedReason,compileMs,plumeCompileMs,errors,scope:'Real flight lab, no Jolt/stage art/planet optics yet'},null,2);
      }catch(error){status.textContent=`FAIL ${error.stack}`;console.error(error);await stop();}
      finally{frameBusy=false;if(!disposed)raf=requestAnimationFrame(tick);}
    }
    raf=requestAnimationFrame(tick);return {stop};
  }catch(error){status.textContent=`FAIL ${error.stack}`;console.error(error);await stop();throw error;}
}
