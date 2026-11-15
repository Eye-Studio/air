import {createTerrainProjectedError} from './terrain-projected-error.mjs';

/** Primary-view-only sampled policy. Keep the original precision everywhere
 * the view can reach; coarsen only triangles wholly beyond a guarded plane.
 * Finite field probes still do not certify continuous displacement bounds. */
export function createTerrainFrustumError(options={}){
  const {cameraPosition,forward,right,up,width,height,fov,minimumMeters=.05,maximumMeters=1}=options;
  const checked=createTerrainProjectedError({...options,minimumMeters,maximumMeters});
  const camera=cameraPosition.slice(),axes=[right.slice(),up.slice(),forward.slice()];
  const focal=height/Math.tan(fov*Math.PI/360);
  const planes=[[focal,0,-width/2],[-focal,0,-width/2],[0,focal,-height/2],[0,-focal,-height/2],[0,0,-1]];
  const guarded=planes.map(normal=>({normal,margin:Math.hypot(...normal)*maximumMeters}));
  const metric=({triangle,frame})=>{
    const points=triangle.map(p=>frame.anchor.map((v,k)=>v-camera[k]+frame.axes.reduce((s,a,j)=>s+a[k]*p[j],0)))
      .map(p=>axes.map(axis=>axis.reduce((s,v,k)=>s+v*p[k],0)));
    const outside=guarded.some(({normal,margin})=>points.every(p=>normal.reduce((s,v,k)=>s+v*p[k],0)>margin));
    return outside?maximumMeters:minimumMeters;
  };
  Object.defineProperty(metric,'viewKey',{value:'terrain-frustum-error-v1:'+checked.viewKey,enumerable:true});
  return Object.freeze(metric);
}
