import init,{RocketFlight,step_rocket_attitude,RocketPlumeState,step_rocket_throttle,rocket_min_throttle,toggle_rocket_throttle} from '../../assets/physics/rocket-flight/rocket-flight.js';
import {createRocketControlStep} from '../../engine/game/rocket-controls-kernel.mjs';
import {createRocketFlightRuntime} from '../../engine/game/rocket-flight-runtime.mjs';
import {createRocketRigidLayer} from '../../engine/game/rocket-rigid-layer.mjs';
import {createRocketPadContacts,rocketContactCloud} from '../../engine/physics/rocket-pad-contacts.mjs';
import {createRocketFlightSession} from '../../engine/game/rocket-flight-session.mjs';
import {createRocketPlumeKernel} from '../../engine/effects/rocket-plume-kernel.mjs';
import {rocketFollowCameraView} from '../../engine/game/rocket-follow-camera.mjs';
import {createRocketMissionSpec,ROCKET_SITE} from '../../engine/game/rocket-mission-spec.mjs';
export async function createRocketWorld({rhi,body,anchor,right,up,math,signal,document,Jolt,onCameraChange=()=>{}}){
  let runtime=null,session=null,layer=null,panel=null,contacts=null,plume=null,disposed=false;
  let following=false;
  const lifetime=new AbortController(),events={signal:lifetime.signal},host=document.defaultView;
  const keys=new Set(),controlKeys=new Set(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','KeyW','KeyS']);
  let throttleDemand=0,rememberedThrottle=0,lastControlMs=null;
  const mission=createRocketMissionSpec({body,anchor,right,up});
  const nominalThrustN=mission.components.reduce((total,value,index)=>index%6===3?total+value:total,0);
  signal.addEventListener('abort',()=>lifetime.abort(),{once:true,signal:lifetime.signal});
  const dispose=()=>{if(disposed)return;disposed=true;keys.clear();const failures=[];
    for(const release of [()=>lifetime.abort(),()=>panel?.remove(),()=>layer?.dispose(),
      ()=>session?.dispose(),()=>runtime?.dispose(),()=>contacts?.dispose(),()=>plume?.dispose()]){
      try{release();}catch(error){failures.push(error);}
    }
    if(failures.length)throw new AggregateError(failures,'Rocket world disposal failed');};
  try{
    await init({module_or_path:new URL('assets/physics/rocket-flight/rocket-flight_bg.wasm',document.baseURI)});signal.throwIfAborted();
    plume=createRocketPlumeKernel(RocketPlumeState,{nominalThrustN,nozzles:mission.render.nozzles,persistentSmoke:true});
    const response=await fetch(mission.render.mesh,{signal});
    if(!response.ok)throw Error(`Rocket mesh HTTP${response.status}`);
    const packet=await response.json();signal.throwIfAborted();
    if(!Jolt){const factory=(await import('/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js')).default;Jolt=await factory();}
    signal.throwIfAborted();
    const mesh=await rhi.uploadRigidMesh(packet.meshes[0],{
      colorURL:mission.render.texture,flipY:mission.render.flip_y});
    signal.throwIfAborted();
    await rhi.prepareRocketPlume();signal.throwIfAborted();
    const asVector=([x,y,z])=>({x,y,z});
    contacts=createRocketPadContacts({Jolt,parts:[rocketContactCloud(packet.meshes[0],mission.contact.pivot)],massKg:mission.contact.mass_kg,
      origin:mission.contact.origin,right:mission.right,up:mission.forward});
    runtime=createRocketFlightRuntime({RocketFlight,controlStep:createRocketControlStep(step_rocket_attitude),body:mission.body,state:mission.state,
      components:mission.components,aerodynamics:mission.aerodynamics,maxAngularSpeed:mission.max_angular_speed,
      orientation:{forward:asVector(mission.forward),right:asVector(mission.right),up:asVector(mission.up)},contacts});
    contacts=null; // Runtime now owns pad teardown.
    const groundRadius=Math.hypot(anchor.x-body.center.x,anchor.y-body.center.y,anchor.z-body.center.z)-ROCKET_SITE.vehicle[1];
    session=createRocketFlightSession({runtime,onAdvance:({dt,frame})=>plume.advance(dt,
      {snapshot:frame.vehicle.snapshot,attitude:frame.attitude,groundRadius})});
    runtime=null; // Session now owns runtime and contacts.
    layer=createRocketRigidLayer({mesh,bodyCenter:body.center,bodyRadius:body.radius,getFlight:()=>session.snapshot().frame,getPlume:plume,
      nozzles:mission.render.nozzles,nominalThrustN,
      makeViewProjection(view,fov,aspect){const out=new Float32Array(16);math.mat4ViewProjRayMatch(out,view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);return out;}});
    panel=document.createElement('section');panel.id='rocketWorldStatus';
    panel.style.cssText='position:fixed;left:12px;top:130px;z-index:20;background:#111d;color:#eee;padding:10px;font:12px monospace;max-width:300px';
    const label=document.createElement('div');label.textContent='Ракета · экспериментальный запуск';
    const run=document.createElement('button');run.id='rocketRun';
    const engineToggle=document.createElement('button');engineToggle.id='rocketEngineToggle';
    const refuel=document.createElement('button');refuel.id='rocketRefuel';refuel.textContent='Заправить до 100% (тест)';
    const stages=document.createElement('button');stages.id='rocketStageSeparation';stages.textContent='Отделение ступеней: недоступно';stages.disabled=true;
    const stageHelp=document.createElement('p');stageHelp.textContent='Модель пока не разделена на ступени. Кнопок отделения и горячих клавиш ещё нет.';
    const step=document.createElement('button');step.textContent='+1 с тяги';
    const coast=document.createElement('button');coast.textContent='+1 с без тяги';
    const follow=document.createElement('button');follow.type='button';follow.id='rocketFollowCamera';
    const distanceLabel=document.createElement('label');distanceLabel.textContent='Дистанция камеры, м ';
    const distance=document.createElement('input');distance.type='range';distance.min=String(mission.camera.min_distance);distance.max=String(mission.camera.max_distance);distance.step='10';distance.value=String(mission.camera.distance);distance.id='rocketCameraDistance';
    const distanceValue=document.createElement('output');distanceValue.textContent=distance.value;
    distanceLabel.append(distance,distanceValue);
    const setFollowing=value=>{if(typeof value!=='boolean')throw TypeError('Follow mode must be boolean');
      following=value;follow.textContent=value?'Следить за ракетой: включено':'Следить за ракетой';
      follow.setAttribute('aria-pressed',String(value));distance.disabled=!value;onCameraChange(value);};
    follow.textContent='Следить за ракетой';follow.setAttribute('aria-pressed','false');distance.disabled=true;
    follow.style.display='block';distanceLabel.style.display='block';
    follow.addEventListener('click',()=>setFollowing(!following),events);
    distance.addEventListener('input',()=>{distanceValue.textContent=distance.value;},events);
    const throttleLabel=document.createElement('label');throttleLabel.textContent='Тяга, % ';
    const throttle=document.createElement('input');throttle.type='range';throttle.min='0';throttle.max='100';throttle.step='1';throttle.value='0';throttle.id='rocketThrottle';
    throttleLabel.append(throttle);
    const setThrottle=value=>{if(throttleDemand>0)rememberedThrottle=throttleDemand;
      throttleDemand=value<rocket_min_throttle()?0:value;throttle.value=String(throttleDemand*100);};
    throttle.addEventListener('input',()=>{setThrottle(Number(throttle.value)/100);},events);
    const steeringLabel=document.createElement('label');
    const steering=document.createElement('input');steering.type='checkbox';steering.checked=true;
    steeringLabel.append(steering,` Управление ракетой: W/S — тяга (0 или ${rocket_min_throttle()*100}–100%), стрелки — наклон, пробел — полная тяга. Выключи для свободной камеры.`);
    const output=document.createElement('pre');
    const applyControls=()=>session.setControls({pitch:Number(keys.has('ArrowUp'))-Number(keys.has('ArrowDown')),
      yaw:Number(keys.has('ArrowRight'))-Number(keys.has('ArrowLeft')),throttle:keys.has('Space')?1:throttleDemand});
    const update=()=>{const status=session.snapshot(),s=status.frame.vehicle.snapshot;
      run.textContent=status.running?'Пауза':'Запуск / продолжить';run.setAttribute('aria-pressed',String(status.running));
      engineToggle.textContent=throttleDemand>0?'Выключить двигатель · E':'Включить двигатель · E';
      const reason={stalled:'Пауза: кадр дольше 250 мс. Нажми продолжить или используй шаг.',inactive:'Пауза: окно не активно.',manual:'Ручной шаг.'}[status.pausedReason]??'';
      const counts=plume.counts();
      output.textContent=`Время ${status.frame.timeSeconds.toFixed(2)} с\nВысота ${s[15].toFixed(2)} м\nСкорость ${Math.hypot(...s.slice(4,7)).toFixed(2)} м/с\nТопливо ${status.frame.vehicle.components[2].toFixed(1)} кг\nОрбита: ${s[19]===1?'да':'нет'}\nОгонь: ${s[13]===1?'да':'нет'} · дым: ${counts.smoke}\n${reason}\nСтупени и миссия ещё в работе.`;
    };
    run.addEventListener('click',()=>{applyControls();session.setRunning(!session.snapshot().running);update();},events);
    refuel.addEventListener('click',()=>{const {frame}=session.refillPropellant();
      plume.advance(0,{snapshot:frame.vehicle.snapshot,attitude:frame.attitude,groundRadius});update();},events);
    const toggleEngine=()=>{
      keys.delete('Space');keys.delete('KeyW');if(throttleDemand>0)rememberedThrottle=throttleDemand;
      setThrottle(toggle_rocket_throttle(throttleDemand,rememberedThrottle));
      applyControls();if(throttleDemand>0)session.setRunning(true);else session.cutoff();
      const frame=session.snapshot().frame;plume.advance(0,{snapshot:frame.vehicle.snapshot,attitude:frame.attitude,groundRadius});update();
    };
    engineToggle.addEventListener('click',toggleEngine,events);
    step.addEventListener('click',()=>{setThrottle(1);applyControls();session.manualStep(1);update();},events);
    coast.addEventListener('click',()=>{setThrottle(0);keys.delete('Space');applyControls();session.manualStep(1);update();},events);
    steering.addEventListener('change',()=>{keys.clear();applyControls();},events);
    const capturesInput=e=>(e.code==='KeyE'||steering.checked&&controlKeys.has(e.code))&&!e.target?.matches?.('input,select,textarea')&&!e.target?.isContentEditable;
    host.addEventListener('keydown',e=>{if(capturesInput(e)){e.preventDefault();if(e.repeat)return;if(e.code==='KeyE'){toggleEngine();return;}keys.add(e.code);
      if((e.code==='Space'||e.code==='KeyW')&&!e.repeat)session.setRunning(true);}},events);
    host.addEventListener('keyup',e=>{if(capturesInput(e))e.preventDefault();keys.delete(e.code);},events);
    const inactive=()=>{keys.clear();setThrottle(0);lastControlMs=null;session.deactivate();update();};
    host.addEventListener('blur',inactive,events);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)inactive();},events);
    panel.append(label,run,engineToggle,throttleLabel,steeringLabel,follow,distanceLabel,step,coast,refuel,stages,stageHelp,output);document.body.append(panel);update();
    return {capturesInput,isFollowing:()=>following,setFollowing,cameraDefaults:Object.freeze({...mission.camera}),
      // Accepted Jolt pad true→false latch from flight runtime; never throttle/altitude.
      hasConfirmedPadSeparation:()=>{
        if(disposed)throw Error('Rocket world disposed');
        return session.snapshot().frame.confirmedPadSeparation===true;
      },
      followView:basis=>following?rocketFollowCameraView(session.snapshot().frame.vehicle.snapshot,body.center,basis,Number(distance.value)):null,
      captureFrame:()=>layer.captureFrame(),advance(nowMs){
      if(disposed)throw Error('Rocket world disposed');
      const dt=lastControlMs===null?0:(nowMs-lastControlMs)/1000;lastControlMs=nowMs;
      if(dt>=0&&dt<=.25&&!document.hidden&&document.hasFocus()){
        setThrottle(step_rocket_throttle(throttleDemand,Number(keys.has('KeyW'))-Number(keys.has('KeyS')),dt));
      }
      applyControls();
      session.tick(nowMs,{active:!document.hidden&&document.hasFocus()});update();},dispose};
  }catch(error){try{dispose();}catch(cleanup){throw new AggregateError([error,cleanup],'Rocket world initialization failed');}throw error;}
}
window.EngineRocketWorld=Object.freeze({create:createRocketWorld,site:ROCKET_SITE});
