const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
const vector=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);

/** Sampled LOD metric, NOT a continuous surface-error certificate. Original
 * 5cm precision is retained where the projection budget is tighter/undefined. */
export function createTerrainProjectedError({cameraPosition,forward,right,up,width,height,fov,
  pixels=.25,minimumMeters=.05,maximumMeters=1}={}){
  if(![cameraPosition,forward,right,up].every(vector)||![width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=16384)
    ||!Number.isFinite(fov)||fov<=0||fov>=170||!Number.isFinite(pixels)||pixels<=0||pixels>1
    ||!Number.isFinite(minimumMeters)||minimumMeters<1e-4||!Number.isFinite(maximumMeters)
    ||maximumMeters<minimumMeters||maximumMeters>100)throw TypeError('Bounded projected terrain metric required');
  const camera=cameraPosition.slice(),axes=[right.slice(),up.slice(),forward.slice()];
  for(let i=0;i<3;i++)for(let j=i;j<3;j++)if(Math.abs(dot(axes[i],axes[j])-(i===j?1:0))>2e-5)
    throw RangeError('Orthonormal view basis required');
  // Match mat4ViewProjRayMatch's doubled projection, not a standard-FOV matrix.
  const focal=height/Math.tan(fov*Math.PI/360);
  const metric=({triangle,frame})=>{
    const points=triangle.map(p=>frame.anchor.map((v,k)=>v-camera[k]+frame.axes.reduce((s,a,j)=>s+a[k]*p[j],0)))
      .map(p=>axes.map(a=>dot(a,p)));
    const z=Math.min(...points.map(p=>p[2]));
    if(!(z>maximumMeters))return minimumMeters;
    const rho=Math.max(...points.flatMap(p=>[Math.abs(p[0]),Math.abs(p[1])]))/z;
    // For a world displacement <=d: pixel displacement <=F*d*(1+rho)/(z-d).
    // Scalar residual is only a sampled proxy for world displacement here.
    const limit=pixels*z/(focal*(1+rho)+pixels);
    return Math.max(minimumMeters,Math.min(maximumMeters,limit));
  };
  Object.defineProperty(metric,'viewKey',{value:'terrain-projected-error-v1:'+JSON.stringify(
    [camera,axes,width,height,fov,pixels,minimumMeters,maximumMeters]),enumerable:true});
  return Object.freeze(metric);
}
