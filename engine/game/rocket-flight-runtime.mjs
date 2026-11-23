import {stepRocketControls,ROCKET_CONTROL_DEFAULTS} from './rocket-flight-controls.mjs';
import {ROCKET_SIMULATION_STEP} from './rocket-mission-spec.mjs';

/** Owns shared-WASM bodies and game control scheduling; never integrates an orbit in JS. */
export function createRocketFlightRuntime({RocketFlight,body,state,components,aerodynamics,orientation,
  maxAngularSpeed=ROCKET_CONTROL_DEFAULTS.maxAngularSpeed,contacts=null,controlStep=stepRocketControls}) {
  if(typeof controlStep!=='function')throw TypeError('Rocket controls require a step function');
  if(contacts!==null && (typeof contacts.resolve!=='function'||typeof contacts.dispose!=='function')){
    throw TypeError('Rocket contacts require resolve and dispose');
  }
  const step=ROCKET_SIMULATION_STEP,options={maxAngularSpeed};
  let attitude=controlStep(orientation,{pitch:0,yaw:0,throttle:state[10]},0,options);
  let main=new RocketFlight(new Float64Array(body),new Float64Array(state),
    new Float64Array(components),new Float64Array(aerodynamics));
  const children=new Map(); let accumulator=0,ticks=0,disposed=false,fault=null;
  // Accepted primary-vehicle pad observation: null unknown/off-volume, false separation, true contact.
  // Only committed 120Hz ticks may update; control-only / publish paths leave it unchanged.
  let padContactTouching=null;
  // Once-per-mission latch: contiguous accepted true → false across fixed steps only.
  // null/off-volume never arms; initial false or throttle alone never counts.
  let confirmedPadSeparation=false;
  function alive(){if(disposed)throw Error('Rocket runtime disposed');if(fault)throw Error(`Rocket runtime faulted: ${fault.message}`);}
  function frame(){
    const snapshot=main.snapshot();
    if(['x','y','z'].some((axis,i)=>Math.abs(snapshot[7+i]-attitude.forward[axis])>1e-8)){
      throw Error('Rocket control and physics direction mismatch');
    }
    return {timeSeconds:ticks*step,attitude,padContactTouching,confirmedPadSeparation,
      vehicle:{id:'vehicle',snapshot,components:main.components()},
      detached:[...children].map(([id,child])=>({id,attitude:child.attitude,
        snapshot:child.flight.snapshot(),components:child.flight.components()}))};
  }
  let accepted;
  try {accepted=frame();}
  catch(error){main.free();throw error;}
  if(contacts && typeof main.apply_contact_correction!=='function'){
    main.free();throw Error('Rocket WASM lacks contact correction; rebuild bindings');
  }
  function propagate(flight,id,next){
    const before=contacts?flight.snapshot():null;
    flight.advance(step);
    if(!contacts)return;
    const correction=contacts.resolve({id,dt:step,before,
      predicted:flight.snapshot(),attitude:structuredClone(next)});
    if(id==='vehicle'){
      let nextTouching;
      if(correction===null)nextTouching=null;
      else if(typeof correction.touching==='boolean')nextTouching=correction.touching;
      else nextTouching=true; // legacy {displacement,deltaVelocity} implies contact
      // Contiguous in-volume true → false only; null never participates in the edge.
      if(!confirmedPadSeparation && padContactTouching===true && nextTouching===false){
        confirmedPadSeparation=true;
      }
      padContactTouching=nextTouching;
    }
    // Separation / unknown: observe only; do not call apply_contact_correction.
    if(correction===null||correction.touching===false)return;
    for(const name of ['displacement','deltaVelocity']){
      const values=correction?.[name];
      if(!values || values.length!==3 || !Array.from(values).every(Number.isFinite)){
        throw TypeError(`Rocket contact ${name} requires finite vector3`);
      }
    }
    flight.apply_contact_correction(new Float64Array(correction.displacement),
      new Float64Array(correction.deltaVelocity));
  }
  function cloneFrame(){return structuredClone(accepted);}
  function publish(){try{accepted=frame();return cloneFrame();}catch(error){fault=error;throw error;}}
  return {
    snapshot(){alive();return cloneFrame();},
    advance(seconds,controls){
      alive();if(!Number.isFinite(seconds)||seconds<0||seconds>.25)throw RangeError('Rocket frame requires0..0.25 seconds');
      // Validate all controls before mutating any physics owner.
      const command=controlStep(attitude,controls,0,options);
      const count=Math.floor((accumulator+seconds+1e-12)/step);
      if(count>30)throw RangeError('Rocket catch-up budget exceeded');
      try {
        if(count===0){
          main.set_direction(command.direction.x,command.direction.y,command.direction.z);
          main.set_throttle(command.throttle);attitude=command;
        }
        for(let i=0;i<count;i++){
          const next=controlStep(attitude,controls,step,options);
          main.set_direction(next.direction.x,next.direction.y,next.direction.z);
          main.set_throttle(next.throttle);propagate(main,'vehicle',next);
          for(const [id,child] of children)propagate(child.flight,id,child.attitude);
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
    refillPropellant(){alive();main.refill_propellant();return publish();},
    separate(id,relativeVelocity,aerodynamic){
      alive();if(children.has(id))throw RangeError('Component already detached');
      const child=main.separate(id,new Float64Array(relativeVelocity),new Float64Array(aerodynamic));
      children.set(id,{flight:child,attitude});return publish();
    },
    dispose(){
      if(disposed)return;disposed=true;
      const failures=[];
      for(const child of children.values())try{child.flight.free();}catch(error){failures.push(error);}
      children.clear();try{main.free();}catch(error){failures.push(error);}main=null;
      try{contacts?.dispose();}catch(error){failures.push(error);}
      if(failures.length)throw new AggregateError(failures,'Rocket runtime disposal failed');
    },
  };
}
