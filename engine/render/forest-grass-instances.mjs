export const FOREST_GRASS_POLICY=Object.freeze({tileMeters:8,instancesPerTile:768,instanceBytes:32,
  nearMeters:12,farMeters:32,fadeMeters:4,maxTiles:96,maxDraws:96,maxInstances:32768,maxNewTiles:2});
const P=FOREST_GRASS_POLICY;
const hash=n=>{n=Math.imul(n^(n>>>16),0x7feb352d);n=Math.imul(n^(n>>>15),0x846ca68b);return(n^(n>>>16))>>>0;};
const finite3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const distanceToTile=(x,z,tx,tz)=>Math.hypot(Math.max(tx-x,0,x-tx-P.tileMeters),Math.max(tz-z,0,z-tz-P.tileMeters));

/** Tiles are fixed to patch-local east/south metres, hence to its authored F64
 * world frame, NEVER the camera grid. Each rank has one permanent location. */
export function createForestGrassInstances({patch,seed=0x47524153,enabled=false}={}){
 if(typeof patch?.queryLocal!=='function'||!Number.isInteger(seed)||seed<0||seed>0xffffffff||typeof enabled!=='boolean')throw TypeError('Grass requires actual patch.queryLocal, uint32 seed and explicit enable');
 const queryHeight=typeof patch.queryHeightLocal==='function'?patch.queryHeightLocal.bind(patch):(x,z)=>patch.queryLocal(x,z)?.height??null;
 const cache=new Map(),domain=Object.freeze({seed,patch}),protectedKeys=new Set();let tick=0,closed=false,started=false,remainingBuilds=0;
 const alive=()=>{if(closed)throw Error('Forest grass instances disposed');};
 function build(x,z){
  let randomState=hash(seed^Math.imul(x,73856093)^Math.imul(z,19349663));
  const random=()=>{randomState=hash(randomState+0x9e3779b9);return randomState/4294967296;};
  const origin=[x*P.tileMeters,0,z*P.tileMeters],data=[];
  // Candidate RNG consumption is fixed even if the patch rejects a point.
  for(let rank=0;rank<P.instancesPerTile;rank++){
   const px=Math.fround(random()*P.tileMeters),pz=Math.fround(random()*P.tileMeters),height=.14+random()*.24,width=.018+random()*.022,angle=random()*Math.PI;
   const groundHeight=queryHeight(origin[0]+px,origin[2]+pz);
   if(groundHeight===null||groundHeight===undefined)continue;
   if(!Number.isFinite(groundHeight))throw RangeError('Grass patch returned nonfinite height');
   data.push(px,groundHeight,pz,height,width,Math.cos(angle),Math.sin(angle),(rank+.5)/P.instancesPerTile);
  }
  return Object.freeze({domain,key:`${x}:${z}`,origin:Object.freeze(origin),data:new Float32Array(data),count:data.length/8});
 }
 return {
  setEnabled(value){alive();if(typeof value!=='boolean')throw TypeError('Grass enable must be boolean');enabled=value;},
  beginFrame(){alive();tick++;remainingBuilds=P.maxNewTiles;protectedKeys.clear();started=true;},
  select({cameraLocal,forwardLocal=null,fovRadians=Math.PI,visibilityMeters=100,isVisible=()=>true}={}){
   alive();if(!finite3(cameraLocal)||cameraLocal.some(v=>Math.abs(v)>1e7)||forwardLocal!==null&&!finite3(forwardLocal)||!Number.isFinite(fovRadians)||fovRadians<=0||fovRadians>2*Math.PI
    ||!Number.isFinite(visibilityMeters)||visibilityMeters<0||typeof isVisible!=='function')throw TypeError('Finite grass local view/visibility required');
   if(!enabled)return {tiles:[],instances:0,triangles:0,builtTiles:0,residentBytes:0};
   if(!started)throw Error('Begin grass instance frame before selection');
   const far=Math.min(P.farMeters,visibilityMeters),candidates=[];
   if(far===0)return {tiles:[],instances:0,triangles:0,builtTiles:0,residentBytes:cache.size*P.instancesPerTile*P.instanceBytes};
   const minY=patch.mesh?.bounds?.min?.y??-Infinity,maxY=(patch.mesh?.bounds?.max?.y??Infinity)+.4;
   const verticalDistance=Math.max(minY-cameraLocal[1],0,cameraLocal[1]-maxY);
   const [cx,,cz]=cameraLocal,forwardLength=forwardLocal?Math.hypot(forwardLocal[0],forwardLocal[2]):0;
   for(let z=Math.floor((cz-far)/P.tileMeters);z<=Math.floor((cz+far)/P.tileMeters);z++)for(let x=Math.floor((cx-far)/P.tileMeters);x<=Math.floor((cx+far)/P.tileMeters);x++){
    const tx=x*P.tileMeters,tz=z*P.tileMeters,distance=Math.hypot(distanceToTile(cx,cz,tx,tz),verticalDistance);
    const grid=patch.grid;
    if(grid&&[grid.minX,grid.maxX,grid.minZ,grid.maxZ].every(Number.isFinite)
      &&(tx>=grid.maxX||tx+P.tileMeters<=grid.minX||tz>=grid.maxZ||tz+P.tileMeters<=grid.minZ))continue;
    if(distance>=far)continue;
    const dx=tx+P.tileMeters/2-cx,dz=tz+P.tileMeters/2-cz;
    if(forwardLength>1e-9&&fovRadians<2*Math.PI&&(dx*(forwardLocal[0]/forwardLength)+dz*(forwardLocal[2]/forwardLength))
      <Math.cos(fovRadians/2)*Math.hypot(dx,dz)-P.tileMeters*Math.SQRT2)continue;
    const bounds={min:[tx-.05,minY,tz-.05],max:[tx+P.tileMeters+.05,maxY,tz+P.tileMeters+.05]};
    if(!isVisible(bounds))continue;
    candidates.push({x,z,key:`${x}:${z}`,distance});
   }
   candidates.sort((a,b)=>a.distance-b.distance||a.z-b.z||a.x-b.x);
   const tiles=[];let builtTiles=0,instances=0;
   for(const candidate of candidates){
    if(tiles.length>=P.maxDraws||instances>=P.maxInstances)break;
    let entry=cache.get(candidate.key);
    if(!entry){
     if(remainingBuilds===0)continue;
     if(cache.size>=P.maxTiles){
      const victim=[...cache.entries()].filter(([key])=>!protectedKeys.has(key)).sort((a,b)=>a[1].last-b[1].last)[0];
      if(!victim)break;cache.delete(victim[0]);
     }
     entry={tile:build(candidate.x,candidate.z),last:tick};cache.set(candidate.key,entry);builtTiles++;remainingBuilds--;
    }
    entry.last=tick;protectedKeys.add(candidate.key);
    const maxRank=candidate.distance<=P.nearMeters?1:1-Math.pow((candidate.distance-P.nearMeters)/(P.farMeters-P.nearMeters),1/8);
    // Rank-sorted prefix; patch holes may remove candidates but never move them.
    let lo=0,hi=entry.tile.count;
    while(lo<hi){const mid=(lo+hi)>>>1;if(entry.tile.data[mid*8+7]<maxRank)lo=mid+1;else hi=mid;}
    let count=lo;
    count=Math.min(count,P.maxInstances-instances);
    if(count){tiles.push(Object.freeze({tile:entry.tile,count}));instances+=count;}
   }
   return {tiles,instances,triangles:instances*2,builtTiles,residentBytes:[...cache.values()].reduce((s,e)=>s+e.tile.data.byteLength,0)};
  },
  dispose(){closed=true;cache.clear();},
 };
}
