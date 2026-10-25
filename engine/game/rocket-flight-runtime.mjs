import {stepRocketControls} from './rocket-flight-controls.mjs';

/** Owns shared-WASM bodies and game control scheduling; never integrates an orbit in JS. */
export function createRocketFlightRuntime({RocketFlight,body,state,components,aerodynamics,orientation,
  maxAngularSpeed=.25}) {
  const step=1/120,options={maxAngularSpeed};
  let attitude=stepRocketControls(orientation,{pitch:0,yaw:0,throttle:state[10]},0,options);
  let main=new RocketFlight(new Float64Array(body),new Float64Array(state),
    new Float64Array(components),new Float64Array(aerodynamics));
  const children=new Map(); let accumulator=0,ticks=0,disposed=false,fault=null;
  function alive(){if(disposed)throw Error('Rocket runtime disposed');if(fault)throw Error(`Rocket runtime faulted: ${fault.message}`);}
  function frame(){
    const snapshot=main.snapshot();
    if(['x','y','z'].some((axis,i)=>Math.abs(snapshot[7+i]-attitude.forward[axis])>1e-8)){
      throw Error('Rocket control and physics direction mismatch');
    }
    return {timeSeconds:ticks*step,attitude,
      vehicle:{id:'vehicle',snapshot,components:main.components()},
      detached:[...children].map(([id,child])=>({id,attitude:child.attitude,
        snapshot:child.flight.snapshot(),components:child.flight.components()}))};
  }
  let accepted;
  try {accepted=frame();}
  catch(error){main.free();throw error;}
  function cloneFrame(){return structuredClone(accepted);}
  function publish(){try{accepted=frame();return cloneFrame();}catch(error){fault=error;throw error;}}
  return {
    snapshot(){alive();return cloneFrame();},
    advance(seconds,controls){
      alive();if(!Number.isFinite(seconds)||seconds<0||seconds>.25)throw RangeError('Rocket frame requires0..0.25 seconds');
      // Validate all controls before mutating any physics owner.
      stepRocketControls(attitude,controls,0,options);
      const count=Math.floor((accumulator+seconds+1e-12)/step);
      if(count>30)throw RangeError('Rocket catch-up budget exceeded');
      try {
        for(let i=0;i<count;i++){
          const next=stepRocketControls(attitude,controls,step,options);
          main.set_direction(next.direction.x,next.direction.y,next.direction.z);
          main.set_throttle(next.throttle);main.advance(step);
          for(const child of children.values())child.flight.advance(step);
          attitude=next;ticks++;
        }
        accumulator=Math.max(0,accumulator+seconds-count*step);
        accepted=frame();return cloneFrame();
      }catch(error){
        // No partially advanced cohort is renderable after a shared solver failure.
        fault=error;throw error;
      }
    },
    setIgnited(id,ignited){
      alive();if(typeof ignited!=='boolean')throw TypeError('Ignition requires a boolean');
      main.set_ignited(id,ignited?1:0);return publish();
    },
    separate(id,relativeVelocity,aerodynamic){
      alive();if(children.has(id))throw RangeError('Component already detached');
      const child=main.separate(id,new Float64Array(relativeVelocity),new Float64Array(aerodynamic));
      children.set(id,{flight:child,attitude});return publish();
    },
    dispose(){
      if(disposed)return;disposed=true;
      for(const child of children.values())child.flight.free();children.clear();main.free();main=null;
    },
  };
}
