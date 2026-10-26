import {ROCKET_CONTROL_DEFAULTS} from './rocket-flight-controls.mjs';

const axes=['x','y','z'];
function number(value,name){
  if(typeof value!=='number'||!Number.isFinite(value))throw TypeError(`${name} must be a finite number`);
  return value;
}
function vector(value,name){
  if(value===null||typeof value!=='object')throw TypeError(`${name} must be a vector object`);
  return axes.map(axis=>number(value[axis],`${name}.${axis}`));
}
function owned(values){return Object.freeze({x:values[0],y:values[1],z:values[2]});}

/** Packet ownership/type adapter only. All attitude mathematics lives in Rust. */
export function createRocketControlStep(stepAttitude){
  if(typeof stepAttitude!=='function')throw TypeError('Rocket WASM lacks step_rocket_attitude; rebuild bindings');
  return function step(previous,controls,dt,options={}){
    if(previous===null||typeof previous!=='object')throw TypeError('previous must be an object');
    if(controls===null||typeof controls!=='object')throw TypeError('controls must be an object');
    if(options===null||typeof options!=='object')throw TypeError('options must be an object');
    const maxAngularSpeed=number(Object.hasOwn(options,'maxAngularSpeed')?options.maxAngularSpeed:
      ROCKET_CONTROL_DEFAULTS.maxAngularSpeed,'maxAngularSpeed');
    if(options.orthonormalTolerance!==undefined&&options.orthonormalTolerance!==ROCKET_CONTROL_DEFAULTS.orthonormalTolerance){
      throw RangeError('Shared rocket kernel has fixed orthonormalTolerance=1e-5');
    }
    const basis=new Float64Array(['forward','right','up'].flatMap(key=>vector(previous[key],key)));
    const command=new Float64Array(['pitch','yaw','throttle'].map(key=>number(controls[key],key)));
    const passthrough={};
    for(const key of ['position','velocity']){
      if(Object.hasOwn(previous,key))passthrough[key]=owned(vector(previous[key],key));
    }
    let packet;
    try{packet=stepAttitude(basis,command,number(dt,'dt'),maxAngularSpeed);}
    catch(error){throw error instanceof Error?error:new RangeError(String(error));}
    if(!(packet instanceof Float64Array)||packet.length!==11||!packet.every(Number.isFinite)){
      throw TypeError('Rocket attitude kernel requires finite owned output11');
    }
    return Object.freeze({forward:owned(packet.subarray(0,3)),right:owned(packet.subarray(3,6)),
      up:owned(packet.subarray(6,9)),direction:owned(packet.subarray(0,3)),
      throttle:packet[9],angularSpeed:packet[10],maxAngularSpeed,...passthrough});
  };
}
