const xyz = (v, label) => {
  const result = [v?.x, v?.y, v?.z];
  if (!result.every(Number.isFinite)) throw RangeError('Finite ' + label + ' required');
  return result;
};
const dot = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180;

/** Bounded spherical geographic caster prototype, NOT the local tangent-grid
 * mesher. Caller authenticates ownership/generation of sampleHeight. Span units
 * are degrees; output units are local metres. Normals are radial approximations,
 * not DEM slope normals. No continuous error or all-caster coverage certificate.
 */
export function buildGeographicCasterMesh({ world, sampleHeight, radius, lat, lon,
  latitudeSpan, longitudeSpan, longitudeSegments = 64, latitudeSegments = 32 } = {}) {
  if (typeof world?.latLonToWorld !== 'function' || typeof world?.geographicFrame !== 'function'
    || typeof sampleHeight !== 'function') throw TypeError('World mapping/frame and synchronous height sampler required');
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(lat) || !Number.isFinite(lon)
    || Math.abs(lon) > 180 || !Number.isFinite(latitudeSpan) || latitudeSpan <= 0 || latitudeSpan >= 180
    || !Number.isFinite(longitudeSpan) || longitudeSpan <= 0 || longitudeSpan >= 180)
    throw RangeError('Finite sphere/center and angular spans in (0,180) required');
  const north = lat + latitudeSpan/2, south = lat - latitudeSpan/2;
  if (!(south > -90 && north < 90)) throw RangeError('Pole-touching/crossing caster domains unsupported');
  const w = longitudeSegments, h = latitudeSegments;
  if (!Number.isSafeInteger(w) || w < 1 || w > 65536 || !Number.isSafeInteger(h) || h < 1 || h > 65536)
    throw RangeError('Positive bounded segment counts required');
  const vertexCount = (w+1)*(h+1), triangleCount = 2*w*h;
  if (vertexCount > 393216 || triangleCount > 131072) throw RangeError('Geographic caster allocation budget exceeded');
  const body = { center: { x: 0, y: 0, z: 0 }, radius, geodeticModel: 'sphere' };
  let sampleCount = 0, minimum = Infinity, maximum = -Infinity;
  const sample = (phi, lambda) => {
    const value = sampleHeight(phi, lambda); sampleCount++;
    if (!Number.isFinite(value) || !Number.isFinite(radius + value) || !(radius + value > 0))
      throw RangeError('Finite synchronous height in positive radial domain required');
    minimum = Math.min(minimum,value); maximum = Math.max(maximum,value); return value;
  };
  const anchorHeight = sample(lat,wrap(lon));
  const geographicFrame = world.geographicFrame({lat,lon:wrap(lon),height:anchorHeight},body);
  const anchor = xyz(geographicFrame?.origin,'anchor');
  const axes = [xyz(geographicFrame?.east,'east'),xyz(geographicFrame?.up,'up'),
    xyz(geographicFrame?.north,'north').map(v=>-v)];
  for(let i=0;i<3;i++)for(let j=i;j<3;j++)
    if(Math.abs(dot(axes[i],axes[j])-(i===j?1:0))>1e-8)throw RangeError('Orthonormal geographic frame required');
  const cross=[axes[0][1]*axes[1][2]-axes[0][2]*axes[1][1],
    axes[0][2]*axes[1][0]-axes[0][0]*axes[1][2],axes[0][0]*axes[1][1]-axes[0][1]*axes[1][0]];
  if(Math.abs(dot(cross,axes[2])-1)>1e-8)throw RangeError('Right-handed east/up/south required');
  const positions=new Float32Array(vertexCount*3),normals=new Float32Array(vertexCount*3);
  const uvs=new Float32Array(vertexCount*2),indices=new Uint32Array(triangleCount*3);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  let maxObservedComponentRoundingMeters=0;
  for(let y=0;y<=h;y++)for(let x=0;x<=w;x++) {
    const phi=north-y*latitudeSpan/h, unwrapped=lon-longitudeSpan/2+x*longitudeSpan/w;
    const lambda=wrap(unwrapped),height=sample(phi,lambda);
    const position=xyz(world.latLonToWorld({lat:phi,lon:lambda,height},body),'mapped vertex');
    const length=Math.hypot(...position);
    if(!(length>0)||!Number.isFinite(length))throw RangeError('Nonzero finite radial vertex required');
    // Subtract in F64 in the zero-centered body frame; cast each final local
    // component once. Do not add a huge world translation before this step.
    const delta=position.map((v,k)=>v-anchor[k]), radial=position.map(v=>v/length),i=y*(w+1)+x;
    for(let k=0;k<3;k++) {
      const local=dot(delta,axes[k]),rounded=Math.fround(local),normal=Math.fround(dot(radial,axes[k]));
      if(!Number.isFinite(rounded)||!Number.isFinite(normal))throw RangeError('Local F32 vertex/normal overflow');
      positions[i*3+k]=rounded;normals[i*3+k]=normal;
      maxObservedComponentRoundingMeters=Math.max(maxObservedComponentRoundingMeters,Math.abs(rounded-local));
      min[k]=Math.min(min[k],rounded);max[k]=Math.max(max[k],rounded);
    }
    uvs[i*2]=(unwrapped+180)/360;uvs[i*2+1]=(90-phi)/180;
  }
  let next=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const a=y*(w+1)+x,b=a+1,c=a+w+1,d=c+1;
    indices.set([a,c,b,b,c,d],next);next+=6;
  }
  // A collapsed uploaded triangle is not silently admitted as caster coverage.
  for(let t=0;t<indices.length;t+=3) {
    const p=indices[t]*3,q=indices[t+1]*3,r=indices[t+2]*3;
    const a=[0,1,2].map(k=>positions[q+k]-positions[p+k]),b=[0,1,2].map(k=>positions[r+k]-positions[p+k]);
    const n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    if(!(Math.hypot(...n)>0))throw RangeError('Collapsed uploaded caster triangle');
  }
  const frame=Object.freeze({anchor:Object.freeze(anchor),axes:Object.freeze(axes.map(Object.freeze))});
  const bounds=Object.freeze({min:Object.freeze(min),max:Object.freeze(max)});
  return {mesh:{positions,normals,uvs,indices},frame,bounds,metadata:Object.freeze({
    lat,lon:wrap(lon),latitudeSpan,longitudeSpan,longitudeSegments:w,latitudeSegments:h,
    vertexCount,triangleCount,sampleCount,radiusMeters:radius,metersPerUnit:1,anchorHeight,
    sampledMinimumHeight:minimum,sampledMaximumHeight:maximum,maxObservedComponentRoundingMeters,
    crossesDateline:lon-longitudeSpan/2 < -180 || lon+longitudeSpan/2 > 180,
    sourceCoverageCertified:false,canonicalV4Certified:false,runtimeAdmitted:false,
    scope:'Spherical geographic sampled triangles; zero-centered body frame, east/up/south local metres. Radial normals approximate slope. ERP U unwrapped; repeat U if textured. Sampled extrema/cast errors only, not source completeness, continuous error or canonical-v4 equivalence.'
  })};
}
