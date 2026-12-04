import {rocketModelFromFlight} from './rocket-render-frame.mjs';
import {ROCKET_MESH_PIVOT} from './rocket-mission-spec.mjs';
import {rocketExhaustLights,rocketSkyFill} from '../effects/rocket-exhaust-lighting.mjs';
const axes=['x','y','z'];
/** Matches finite exhaust emitters and line-light packing; smoke can stay lit while this is true. */
export function rocketFlightIlluminated(snapshot){
  return snapshot[13]===1&&snapshot[11]>0;
}
/** Host temporal policy for rocket cutoff vs last presented illumination (browser app.js). */
export function applyRocketCutoffTemporalPolicy({
  rocketMission,temporalBlend,illuminatedThisFrame,lastAcceptedIlluminated,
  pendingCutoffHistoryReset,forceResetAccumulation,
}){
  let pending=pendingCutoffHistoryReset,force=forceResetAccumulation;
  if(rocketMission&&temporalBlend>0.0001&&illuminatedThisFrame!==null){
    if(lastAcceptedIlluminated===true&&illuminatedThisFrame===false)pending=true;
    if(pending)force=true;
  }else if(temporalBlend<=0.0001)pending=false;
  return {pendingCutoffHistoryReset:pending,forceResetAccumulation:force};
}
/** Updates last accepted illumination only after a real presented rocket drawable. */
export function acceptRocketPresentedIllumination({rocketMission,skipSceneRender,illuminatedThisFrame}){
  if(rocketMission&&!skipSceneRender&&illuminatedThisFrame!==null)
    return {lastAcceptedIlluminated:illuminatedThisFrame,pendingCutoffHistoryReset:false};
  return null;
}
export function createRocketRigidLayer({mesh,bodyCenter,bodyRadius,getFlight,makeViewProjection,getPlume=null,nozzles=[],nominalThrustN=1}){
  let previous=new Map(),disposed=false;
  const vector=v=>axes.map(k=>v[k]);
  return {
    captureFrame(){
      if(disposed)throw Error('Rocket rigid layer disposed');
      const flight=getFlight(),snapshot=flight.vehicle.snapshot.slice();
      const particles=getPlume?.particles([0,0,0])??null;
      if(particles?.some(p=>p.kind==='smoke')&&typeof getPlume?.shadeParticles!=='function')
        throw Error('Rocket smoke requires shared lighting; unlit albedo cannot be rendered');
      const attitude=structuredClone(flight.attitude),pending=new Map();let closed=false;
      const lights=getPlume?.lights ? getPlume.lights([0,0,0],bodyRadius)
        : rocketExhaustLights({snapshot,attitude,nozzles,nominalThrustN,bodyRadius});
      const exhaustActive=lights.length>0;
      const captured={
        exhaustActive,
        lightsForOrigin(origin){
          if(disposed||closed)throw Error('Rocket rigid frame expired');
          const offset=axes.map(k=>origin[k]-bodyCenter[k]);
          return lights.map(light=>({...light,color:light.color.slice(),
            p0:light.p0.map((v,i)=>v-offset[i]),p1:light.p1.map((v,i)=>v-offset[i])}));
        },
        createForView(view,frame){
          if(disposed||closed)throw Error('Rocket rigid frame expired');
          const width=view.width??view.resolutionWidth??frame.renderWidth;
          const height=view.height??view.resolutionHeight??frame.renderHeight;
          const id=view.viewId??'mono';
          const origin=Object.fromEntries(axes.map(k=>[k,view.renderOrigin[k]+(view.camPos?.[k]??0)-bodyCenter[k]]));
          const model=rocketModelFromFlight(snapshot,attitude,origin,Object.fromEntries(axes.map((k,i)=>[k,ROCKET_MESH_PIVOT[i]])));
          const vp=makeViewProjection(view,frame.fov,width/height);
          const old=previous.get(id),motion=!!old&&!frame.resetMotionBlur&&old.width===width&&old.height===height;
          const words=new Float32Array(104);words.set(vp);words.set(model,16);words.set(model,32);
          const sun=vector(frame.sunDir),length=Math.hypot(...sun);sun.forEach((v,i)=>sun[i]=v/Math.max(length,1e-10));
          const position=[...snapshot.slice(1,4)],altitude=Math.hypot(...position)-bodyRadius;
          const b=position.reduce((s,v,i)=>s+v*sun[i],0);
          const eclipsed=b<0&&b*b>=altitude*(2*bodyRadius+altitude);
          const light=frame.enableSun&&!eclipsed?frame.sunIntensity*.06:0;
          words.set([0,0,0,0],48);words.set([...sun,.65],52);
          const sky=rocketSkyFill(position,sun,frame);
          words.set([light,light*.98,light*.94,0],56);words.set([.012*sky,.015*sky,.02*sky,0],60);
          words.set(motion?old.vp:vp,64);words.set(motion?old.model:model,80);
          words.set([width,height,motion?1:0,view.x??0],96);words.set([view.y??0,0,0,0],100);
          pending.set(id,{vp:vp.slice(),model:model.slice(),width,height});
          return [{mesh,frame:words}];
        },
        commit(){if(disposed||closed)throw Error('Rocket rigid frame expired');previous=pending;closed=true;},
        discard(){closed=true;pending.clear();},
      };
      if(particles)captured.plumeForView=(view,frame)=>{
        if(disposed||closed)throw Error('Rocket rigid frame expired');
        const origin=axes.map(k=>view.renderOrigin[k]+(view.camPos?.[k]??0)-bodyCenter[k]);
        const width=view.width??view.resolutionWidth??frame.renderWidth;
        const height=view.height??view.resolutionHeight??frame.renderHeight;
        return {viewProjection:makeViewProjection(view,frame.fov,width/height),
          cameraRight:vector(view.camRight),cameraUp:vector(view.camUp),
          particles:getPlume?.shadeParticles ? getPlume.shadeParticles(particles,lights,origin,bodyRadius,frame)
            : particles.map(p=>({...p,position:p.position.map((v,i)=>v-origin[i])}))};
      };
      return captured;
    },
    dispose(){disposed=true;previous.clear();},
  };
}
