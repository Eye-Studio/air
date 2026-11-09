const keys=['x','y','z'];
const vec=(value,name)=>{
  const result=keys.map(key=>value?.[key]);
  if(!result.every(Number.isFinite))throw TypeError(`Finite fog ${name} required`);
  return result;
};

/** Shared 128-byte fog ABI. Subtract global anchors before adding local camera
 * offsets: adding them first can erase sub-metre motion in large worlds. */
export function packLocalFogFrame({viewport,view,frame,volume,sourceRadiance}){
  if(volume?.kind!=='local-fog-ellipsoid-v1')throw TypeError('Local fog volume required');
  const {x,y,width,height}=viewport??{};
  if(![x,y,width,height].every(Number.isSafeInteger)||x<0||y<0||width<1||height<1||x+width>0xffffffff||y+height>0xffffffff)
    throw RangeError('Local fog viewport required');
  if(!Number.isFinite(frame?.fov)||frame.fov<=0||frame.fov>=180)throw RangeError('Local fog field of view required');
  if(!Array.isArray(sourceRadiance)||sourceRadiance.length!==3||!Array.from(sourceRadiance).every(v=>Number.isFinite(v)&&v>=0))
    throw RangeError('Nonnegative finite fog radiance required');
  const origin=vec(view?.renderOrigin,'render origin'),position=vec(view?.camPos??{x:0,y:0,z:0},'camera position');
  const basis=['camForward','camRight','camUp'].map(name=>vec(view?.[name],name));
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const dot=basis[i].reduce((sum,v,k)=>sum+v*basis[j][k],0);
    if(Math.abs(dot-(i===j?1:0))>1e-4)throw RangeError('Orthonormal fog camera basis required');
  }
  const project=v=>volume.axes.map((axis,i)=>axis.reduce((sum,a,k)=>sum+a*v[k],0)/volume.radii[i]);
  const packet=new Float32Array(32);
  new Uint32Array(packet.buffer).set([x,y,width,height]);
  packet.set(project(origin.map((v,i)=>(v-volume.center[i])+position[i])),4);
  basis.forEach((axis,i)=>packet.set(project(axis),8+i*4));
  packet.set([Math.tan(frame.fov*Math.PI/360),volume.coreRadius,volume.extinction,1e7],20);
  packet.set(sourceRadiance,24);
  if(frame.enableSun){
    const sun=vec(frame.sunDir,'sun direction'),length=Math.hypot(...sun);
    if(!(length>1e-8)||!Number.isFinite(frame.sunIntensity)||frame.sunIntensity<0)throw RangeError('Finite fog solar input required');
    const direction=sun.map(v=>v/length);
    basis.forEach((axis,i)=>{packet[11+i*4]=axis.reduce((sum,v,k)=>sum+v*direction[k],0);});
    packet[27]=volume.axes[1].reduce((sum,v,k)=>sum+v*direction[k],0);
    packet.set(project(direction),28);packet[31]=frame.sunIntensity;
  }
  // rect contains integer bit patterns, not floats; validate only float fields.
  if(!packet.subarray(4).every(Number.isFinite))throw RangeError('Finite fog frame required');
  return packet;
}
