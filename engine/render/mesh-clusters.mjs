const MAX_TRIANGLES=131072,MAX_VERTICES=393216,MAX_CLUSTERS=256;
const shared=a=>Object.prototype.toString.call(a.buffer)==='[object SharedArrayBuffer]';
const vector=a=>Array.isArray(a)&&a.length===3&&Array.from(a).every(Number.isFinite);

/** Indexed local-space bounds only. World-origin subtraction belongs upstream. */
export function buildMeshClusters(mesh,{trianglesPerCluster=1024,maxClusters=256}={}) {
  const {positions,indices}=mesh??{};
  if(!(positions instanceof Float32Array)||shared(positions)||positions.length%3||positions.length<9
    ||positions.length/3>MAX_VERTICES||!positions.every(Number.isFinite)
    ||!(indices instanceof Uint32Array)||shared(indices)||!indices.length||indices.length%3
    ||indices.length/3>MAX_TRIANGLES||!Number.isSafeInteger(trianglesPerCluster)
    ||trianglesPerCluster<1||trianglesPerCluster>MAX_TRIANGLES||!Number.isSafeInteger(maxClusters)
    ||maxClusters<1||maxClusters>MAX_CLUSTERS)
    throw RangeError('Bounded finite F32 indexed triangle mesh and cluster budget required');
  const vertices=positions.length/3;
  for(const index of indices)if(index>=vertices)throw RangeError('Mesh cluster index outside vertices');
  const size=Math.max(trianglesPerCluster,Math.ceil(indices.length/3/maxClusters))*3,clusters=[];
  for(let firstIndex=0;firstIndex<indices.length;firstIndex+=size){
    const indexCount=Math.min(size,indices.length-firstIndex),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let j=firstIndex;j<firstIndex+indexCount;j++)for(let axis=0;axis<3;axis++){
      const value=positions[indices[j]*3+axis];min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);
    }
    clusters.push(Object.freeze({firstIndex,indexCount,bounds:Object.freeze({min:Object.freeze(min),max:Object.freeze(max)})}));
  }
  return Object.freeze(clusters);
}

/** Conservative affine/projective corner test, not occlusion or geometric LOD.
 * F32-scale evaluation reserve deliberately retains numerically marginal boxes.
 */
export function selectMeshClusterRanges(clusters,viewProjection,model) {
  if(!Array.isArray(clusters)||clusters.length>MAX_CLUSTERS
    ||![viewProjection,model].every(m=>m instanceof Float32Array&&!shared(m)&&m.length===16&&m.every(Number.isFinite)))
    throw RangeError('Bounded clusters and finite F32 column-major matrices required');
  let end=0;
  const prepared=clusters.map(cluster=>{
    const {firstIndex,indexCount,bounds}=cluster??{};
    if(!Number.isSafeInteger(firstIndex)||!Number.isSafeInteger(indexCount)||firstIndex<end||firstIndex%3
      ||indexCount<=0||indexCount%3||!Number.isSafeInteger(firstIndex+indexCount)
      ||firstIndex+indexCount>MAX_TRIANGLES*3||!vector(bounds?.min)||!vector(bounds?.max)
      ||bounds.min.some((v,i)=>v>bounds.max[i]))throw RangeError('Ordered finite mesh cluster required');
    end=firstIndex+indexCount;
    return {firstIndex,indexCount,min:bounds.min.slice(),max:bounds.max.slice()};
  });
  const result=[];
  for(const cluster of prepared){
    const outside=[true,true,true,true,true,true];let uncertain=false;
    for(let corner=0;corner<8;corner++){
      const p=[0,1,2].map(i=>(corner&(1<<i))?cluster.max[i]:cluster.min[i]);p.push(1);
      const world=[0,0,0,0],scale=[0,0,0,0],clip=[0,0,0,0],magnitude=[0,0,0,0];
      for(let row=0;row<4;row++)for(let col=0;col<4;col++){
        const term=model[col*4+row]*p[col];world[row]+=term;scale[row]+=Math.abs(term);
      }
      for(let row=0;row<4;row++)for(let col=0;col<4;col++){
        clip[row]+=viewProjection[col*4+row]*world[col];
        magnitude[row]+=Math.abs(viewProjection[col*4+row])*scale[col];
      }
      if(![...world,...scale,...clip,...magnitude].every(v=>Number.isFinite(v)&&Math.abs(v)<=3.4028234663852886e38)){uncertain=true;break;}
      const planes=[clip[3]+clip[0],clip[3]-clip[0],clip[3]+clip[1],clip[3]-clip[1],clip[2],clip[3]-clip[2]];
      const sizes=[magnitude[3]+magnitude[0],magnitude[3]+magnitude[0],magnitude[3]+magnitude[1],
        magnitude[3]+magnitude[1],magnitude[2],magnitude[3]+magnitude[2]];
      for(let i=0;i<6;i++){
        const slack=128*2**-23*sizes[i]+128*2**-126;
        if(!Number.isFinite(planes[i])||!Number.isFinite(slack)||!(planes[i]<-slack))outside[i]=false;
      }
    }
    if(!uncertain&&outside.some(Boolean))continue;
    const previous=result.at(-1);
    if(previous&&previous.firstIndex+previous.indexCount===cluster.firstIndex)previous.indexCount+=cluster.indexCount;
    else result.push({firstIndex:cluster.firstIndex,indexCount:cluster.indexCount});
  }
  return result;
}
