const pair=v=>Array.isArray(v)&&v.length===2&&Array.from(v).every(Number.isFinite)&&v[0]<=v[1];
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const product=(a,b)=>{
  const v=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];
  return [Math.min(...v),Math.max(...v)];
};
function trig(interval,fn){
  const a=interval[0]*Math.PI/180,b=interval[1]*Math.PI/180,values=[fn(a),fn(b)];
  for(let k=Math.ceil(a/(Math.PI/2));k<=Math.floor(b/(Math.PI/2));k++)values.push(fn(k*Math.PI/2));
  return [Math.min(...values),Math.max(...values)];
}

function waveRange(cosine,sine,interval){
  const a=interval[0]*Math.PI/180,b=interval[1]*Math.PI/180;
  const wave=t=>cosine*Math.cos(t)+sine*Math.sin(t),values=[wave(a),wave(b)];
  const phase=Math.atan2(sine,cosine);
  for(let k=Math.ceil((a-phase)/Math.PI);k<=Math.floor((b-phase)/Math.PI);k++)values.push(wave(phase+k*Math.PI));
  return [Math.min(...values),Math.max(...values)];
}

function projectedNormal(axis,latitude,longitude){
  const h=waveRange(axis[2],axis[0],longitude);
  const a=waveRange(h[0],axis[1],latitude),b=waveRange(h[1],axis[1],latitude);
  return [Math.min(a[0],b[0]),Math.max(a[1],b[1])];
}

/** F64 AABB encloses an entire supplied spherical radial/geographic cell, not
 * a sampled triangle. Caller still owns actual height/source completeness. */
export function geographicShellBox({latitude,longitude,height,bodyRadius,bodyCenter=[0,0,0],renderOrigin=[0,0,0],projectionAxes}={}){
  if(!pair(latitude)||latitude[0]<-90||latitude[1]>90||!pair(longitude)
    ||longitude[1]-longitude[0]>360||longitude.some(v=>Math.abs(v)>720)
    ||!pair(height)||!Number.isFinite(bodyRadius)||bodyRadius<1||bodyRadius>1e10
    ||bodyRadius+height[0]<=0||Math.max(...height.map(Math.abs))>bodyRadius*.5
    ||!vector(bodyCenter)||!vector(renderOrigin)||[...bodyCenter,...renderOrigin].some(v=>Math.abs(v)>1e15))
    throw RangeError('Finite spherical geographic cell and radial bounds required');
  if(projectionAxes!==undefined&&(!Array.isArray(projectionAxes)||projectionAxes.length!==3
    ||!Array.from(projectionAxes).every(axis=>vector(axis)&&Math.abs(Math.hypot(...axis)-1)<1e-12)))
    throw RangeError('Three finite unit projection axes required');
  const radial=[bodyRadius+height[0],bodyRadius+height[1]],cosLat=trig(latitude,Math.cos);
  const axes=[product(cosLat,trig(longitude,Math.sin)),trig(latitude,Math.sin),product(cosLat,trig(longitude,Math.cos))];
  const relative=bodyCenter.map((v,i)=>v-renderOrigin[i]);
  const guard=128*Number.EPSILON*Math.max(1,...radial,...bodyCenter.map(Math.abs),...renderOrigin.map(Math.abs));
  const normals=projectionAxes?projectionAxes.map(axis=>projectedNormal(axis,latitude,longitude)):axes;
  const bounds=normals.map((axis,i)=>{
    const offset=projectionAxes?relative.reduce((s,v,k)=>s+v*projectionAxes[i][k],0):relative[i];
    const range=product(radial,axis);return [offset+range[0]-guard,offset+range[1]+guard];
  });
  return Object.freeze({min:Object.freeze(bounds.map(b=>b[0])),max:Object.freeze(bounds.map(b=>b[1])),
    ...(projectionAxes?{projectionAxes:Object.freeze(projectionAxes.map(axis=>Object.freeze(axis.slice()))),
      projectionOrigin:Object.freeze(renderOrigin.slice())}:{}),
    arithmeticGuardMeters:guard,sourceCoverageCertified:false,gpuCertified:false,
    scope:'F64 supplied spherical-cell enclosure with host arithmetic reserve; not actual height-source, ellipsoid, GPU rounding or ray coverage certification.'});
}
