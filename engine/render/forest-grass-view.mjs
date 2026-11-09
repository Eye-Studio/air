const xyz=v=>['x','y','z'].map(k=>v?.[k]);
export function selectForestGrassView(cover,{anchor,axes,bounds},view,viewport,fov){
 const origin=xyz(view.renderOrigin),offset=xyz(view.camPos),forward=xyz(view.camForward);
 if(![...origin,...offset,...forward,fov].every(Number.isFinite)||fov<=0||fov>=180)throw RangeError('Finite grass view required');
 const delta=origin.map((v,i)=>(v-anchor[i])+offset[i]);
 const cameraLocal=axes.map(a=>a.reduce((s,v,i)=>s+v*delta[i],0));
 const gap=cameraLocal.map((v,i)=>Math.max(bounds.min[i]-v,0,v-bounds.max[i]));
 // Reject far planetary views before bounded local tile enumeration.
 if(Math.hypot(...gap)>=FOREST_GRASS_POLICY.farMeters)return {tiles:[],instances:0,triangles:0,builtTiles:0};
 const forwardLocal=axes.map(a=>a.reduce((s,v,i)=>s+v*forward[i],0));
 const fovRadians=2*Math.atan(Math.tan(fov*Math.PI/360)*viewport.width/viewport.height);
 return cover.select({cameraLocal,forwardLocal,fovRadians,visibilityMeters:100});
}
import {FOREST_GRASS_POLICY} from './forest-grass-instances.mjs';
