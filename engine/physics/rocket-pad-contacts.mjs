import {createRocketContactWorld,ROCKET_PAD_HALF_EXTENT_M} from './rocket-contact-world.mjs';

const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function vector(v,name){
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw RangeError(`Rocket pad ${name}`);
  return v.slice();
}

/** Conservative convex envelope of source vertices; never a visual/shadow proxy. */
export function rocketContactCloud(mesh,pivot){
  vector(pivot,'pivot');
  if(!mesh?.positions||mesh.positions.length%3!==0)throw TypeError('Rocket contact mesh positions');
  const unique=new Map();
  for(let i=0;i<mesh.positions.length;i+=3){
    const p=vector(mesh.positions.slice(i,i+3),'vertex').map((v,j)=>v-pivot[j]);
    unique.set(p.join(','),p);
    if(unique.size>8192)throw RangeError('Rocket contact source point budget');
  }
  if(unique.size<4)throw RangeError('Rocket contact needs four distinct source points');
  return [...unique.values()];
}

function quaternion(columns){
  const [a,b,c]=columns,m00=a[0],m11=b[1],m22=c[2],trace=m00+m11+m22;
  let q;
  if(trace>0){const s=2*Math.sqrt(1+trace);q=[(b[2]-c[1])/s,(c[0]-a[2])/s,(a[1]-b[0])/s,s/4];}
  else if(m00>m11&&m00>m22){const s=2*Math.sqrt(1+m00-m11-m22);q=[s/4,(b[0]+a[1])/s,(c[0]+a[2])/s,(b[2]-c[1])/s];}
  else if(m11>m22){const s=2*Math.sqrt(1+m11-m00-m22);q=[(b[0]+a[1])/s,s/4,(c[1]+b[2])/s,(c[0]-a[2])/s];}
  else{const s=2*Math.sqrt(1+m22-m00-m11);q=[(c[0]+a[2])/s,(c[1]+b[2])/s,s/4,(a[1]-b[0])/s];}
  const n=Math.hypot(...q);return q.map(v=>v/n);
}

/** A finite local pad, with f64 inertial translation outside the contact volume.
 * Attitude is actuator-controlled (translation DOFs only); free tumbling is not modeled.
 */
export function createRocketPadContacts({Jolt,parts,massKg,origin,right,up}){
  origin=vector(origin,'origin');right=vector(right,'right');up=vector(up,'up');
  if(Math.abs(dot(right,right)-1)>1e-8||Math.abs(dot(up,up)-1)>1e-8||Math.abs(dot(right,up))>1e-8){
    throw RangeError('Rocket pad orthonormal frame');
  }
  const axes=[right,up,cross(right,up)];
  const local=v=>axes.map(a=>dot(v,a));
  const world=v=>[0,1,2].map(i=>axes.reduce((s,a,j)=>s+a[i]*v[j],0));
  const solver=createRocketContactWorld({Jolt,parts,massKg,initialPosition:[0,100,0],
    initialRotation:[0,0,0,1],controlledAttitude:true});
  const reach=Math.max(...parts.flat().map(p=>Math.hypot(...p)));
  let disposed=false;
  return {
    resolve({id,dt,before,predicted,attitude}){
      if(disposed)throw Error('Rocket pad disposed');
      if(id!=='vehicle')throw Error('Detached rocket needs an authored contact body');
      const p0=local([...before.slice(1,4)].map((v,i)=>v-origin[i]));
      const p1=local([...predicted.slice(1,4)].map((v,i)=>v-origin[i]));
      // No round-trip through f32 Jolt in a contact-free orbit or above the pad.
      if(Math.min(p0[1],p1[1])>reach+.1)return null;
      if(Math.min(p0[0],p1[0])>ROCKET_PAD_HALF_EXTENT_M+reach||Math.max(p0[0],p1[0])<-ROCKET_PAD_HALF_EXTENT_M-reach
        ||Math.min(p0[2],p1[2])>ROCKET_PAD_HALF_EXTENT_M+reach||Math.max(p0[2],p1[2])<-ROCKET_PAD_HALF_EXTENT_M-reach)return null;
      const toArray=v=>[v.x,v.y,v.z];
      const columns=[local(toArray(attitude.right)),local(toArray(attitude.forward)),local(toArray(attitude.up).map(v=>-v))];
      const sweep=p1.map((v,i)=>(v-p0[i])/dt);
      const solved=solver.step({dt,position:p0,rotation:quaternion(columns),velocity:sweep,
        angularVelocity:[0,0,0],massKg:predicted[10]});
      // null = off-volume/unknown; false = solved separation; true = Jolt contact this step.
      if(!solved.touching)return {touching:false};
      return {touching:true,displacement:world(solved.position.map((v,i)=>v-p1[i])),
        deltaVelocity:world(solved.velocity.map((v,i)=>v-sweep[i]))};
    },
    dispose(){if(disposed)return;disposed=true;solver.dispose();},
  };
}
