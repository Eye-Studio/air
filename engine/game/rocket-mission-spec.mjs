import {ROCKET_CONTROL_DEFAULTS} from './rocket-flight-controls.mjs';
import {ROCKET_PAD_HALF_EXTENT_M} from '../physics/rocket-contact-world.mjs';

export const ROCKET_SITE=Object.freeze({vehicle:Object.freeze([0,25,-40]),camera:Object.freeze([110,65,100])});
export const ROCKET_SIMULATION_STEP=1/120;
export const ROCKET_MESH_PIVOT=Object.freeze([0,22.5,0]);
const axes=['x','y','z'];
const vector=v=>{
  if(!v||!axes.every(k=>Number.isFinite(v[k])))throw RangeError('Rocket authoring vector');
  return axes.map(k=>v[k]);
};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);

/** Game-authored mission data, consumed by both WASM and native hosts. */
export function createRocketMissionSpec({body,anchor,right,up}) {
  if(!body||![body.radius,body.g].every(v=>Number.isFinite(v)&&v>0))throw RangeError('Rocket authoring body');
  const center=vector(body.center),position=vector(anchor),r=vector(right),u=vector(up);
  const mu=body.g*body.radius*body.radius;
  const relative=position.map((v,i)=>v-center[i]);
  const padOrigin=relative.map((v,i)=>v-ROCKET_SITE.vehicle[1]*u[i]);
  if(!Number.isFinite(mu)||![...relative,...padOrigin].every(Number.isFinite))throw RangeError('Rocket authoring finite body-relative frame');
  if(Math.abs(dot(r,r)-1)>1e-8||Math.abs(dot(u,u)-1)>1e-8||Math.abs(dot(r,u))>1e-8)throw RangeError('Rocket authoring basis');
  const components=[1,25000,200000,5500000,310,1],payload=8000;
  const mass=components.reduce((total,value,index)=>index%6===1||index%6===2?total+value:total,payload);
  const nozzleY=-ROCKET_MESH_PIVOT[1];
  return {
    schema_version:1,
    body:[body.radius,mu,1.225,8500,120000],
    state:[...relative,0,0,0,...u,payload,0],
    components,aerodynamics:[1,.3,15],right:r,forward:u,up:cross(u,r),
    step:ROCKET_SIMULATION_STEP,max_angular_speed:ROCKET_CONTROL_DEFAULTS.maxAngularSpeed,
    contact:{
      mass_kg:mass,origin:padOrigin,pivot:ROCKET_MESH_PIVOT.slice(),
      half_size:ROCKET_PAD_HALF_EXTENT_M,
    },
    render:{
      mesh:'assets/models/rocket/flight-mesh.json',
      texture:'assets/models/rocket/tripo_convert_c9d6735d-f4d1-4d25-98e6-b77bcef4dc24.fbm/tripo_rgb_d6b63b7f-db68-45e3-a299-1317a5c57829.png',
      flip_y:true,pivot:ROCKET_MESH_PIVOT.slice(),
      nozzles:[[0,nozzleY,0],[3.5,nozzleY,0],[-3.5,nozzleY,0],[0,nozzleY,3.5],[0,nozzleY,-3.5]],
    },
    camera:{distance:160,min_distance:40,max_distance:2000,fov:70},
  };
}
