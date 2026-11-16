const require=(ok,message)=>{if(!ok)throw RangeError('Centroid geometry: '+message);};
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const shared=v=>typeof SharedArrayBuffer!=='undefined'&&v?.buffer instanceof SharedArrayBuffer;
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((sum,x,k)=>sum+x*b[k],0);
const edgeKey=(a,b)=>Math.min(a,b)+':'+Math.max(a,b);
function faceNormal(positions,ids){
  const [a,b,c]=ids.map(id=>Array.from(positions.subarray(id*3,id*3+3)));
  const n=cross(b.map((x,k)=>x-a[k]),c.map((x,k)=>x-a[k]));
  require(n.every(Number.isFinite)&&Number.isFinite(Math.hypot(...n))&&Math.hypot(...n)>0,'finite nonzero world face');return n;
}
function edgeCounts(indices){
  const edges=new Map();
  for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++){
    const from=indices[i+k],to=indices[i+(k+1)%3],key=edgeKey(from,to),old=edges.get(key);
    if(old){require(old.count===1&&old.from===to&&old.to===from,'opposite edge incidence');old.count++;}
    else edges.set(key,{from,to,count:1});
  }
  return edges;
}

/** Pure geometry replay. Stored LOCAL values are authoritative replay inputs;
 * this does not solve, sample, authenticate sources or grant validation.
 * sourceQueries in output metadata is a HISTORICAL ledger value, not work here.
 */
export function applyConformingCentroidGeometry({conforming:old,solves,tileFrames,
  solveQueries,failedCensusSHA256:failedSHA,oldFieldGeometrySHA256:oldHash}={}){
  const n=old?.mesh?.positions?.length/3,t=old?.mesh?.indices?.length/3;
  require(Number.isInteger(n)&&n>=3&&n<=131072&&Number.isInteger(t)&&t>0&&t<=32768
    &&Array.isArray(solves)&&solves.length>0&&solves.length<=t,'bounded old geometry and projections');
  require(Number.isSafeInteger(solveQueries)&&solveQueries>=solves.length&&solveQueries<=12*solves.length
    &&/^[0-9a-f]{64}$/.test(failedSHA)&&/^[0-9a-f]{64}$/.test(oldHash),'historical solve ledger');
  const newN=n+solves.length,newT=t+2*solves.length,plannedBytes=93*newN+22*newT;
  require(newN<=131072&&newT<=32768&&plannedBytes<=64*1024*1024,'output geometry/scratch caps');
  const arrays=[[old.mesh.positions,Float64Array,n*3],[old.mesh.normals,Float32Array,n*3],[old.mesh.uvs,Float32Array,n*2],
    [old.mesh.indices,Uint32Array,t*3],[old.geographicCoordinates,Float64Array,n*2],[old.geometricIDs,Uint32Array,n],
    [old.ownerTileIndices,Uint8Array,n],[old.ownerVertexIndices,Uint32Array,n],[old.inputTileIndices,Uint8Array,t],[old.inputTriangleIndices,Uint32Array,t]];
  for(const [a,type,length]of arrays)require(a instanceof type&&!shared(a)&&a.length===length&&a.every(Number.isFinite),'finite owned input stream');
  require(old.mesh.indices.every(i=>i<n)&&old.geometricIDs.every((id,i)=>id===i),'old geometric IDs');
  require(vector(old.frame?.anchor)&&JSON.stringify(old.frame.axes)==='[[1,0,0],[0,1,0],[0,0,1]]','shared world frame');
  require(Array.isArray(tileFrames)&&tileFrames.length===16&&tileFrames.every(frame=>vector(frame?.axes?.[1])),'original tile up vectors');
  solves.forEach((record,i)=>{
    require(Number.isInteger(record.parentFace)&&record.parentFace>=0&&record.parentFace<t
      &&(i===0||record.parentFace>solves[i-1].parentFace)&&record.newVertex===n+i&&vector(record.storedLocalPosition)
      &&Number.isFinite(record.latitude)&&record.latitude>=-90&&record.latitude<=90
      &&Number.isFinite(record.longitude)&&record.longitude>=-180&&record.longitude<=180,'ordered finite stored projection');
    require(Array.isArray(record.originalVertices)&&record.originalVertices.length===3
      &&record.originalVertices.every((id,k)=>id===old.mesh.indices[record.parentFace*3+k]),'projection parent endpoints');
  });
  const positions=new Float64Array(newN*3);positions.set(old.mesh.positions);
  const normals=new Float32Array(newN*3),uvs=new Float32Array(newN*2);uvs.set(old.mesh.uvs);
  const geography=new Float64Array(newN*2);geography.set(old.geographicCoordinates);
  const geometricIDs=new Uint32Array(newN);geometricIDs.set(old.geometricIDs);
  const ownerTileIndices=new Uint8Array(newN);ownerTileIndices.set(old.ownerTileIndices);
  const ownerVertexIndices=new Uint32Array(newN);ownerVertexIndices.set(old.ownerVertexIndices);
  const verticesByFace=new Map();
  for(const record of solves){
    const {parentFace:face,newVertex:id,storedLocalPosition:stored,latitude,longitude}=record;
    positions.set(stored,id*3);uvs.set([(longitude+180)/360,(90-latitude)/180],id*2);geography.set([longitude,latitude],id*2);
    geometricIDs[id]=id;ownerTileIndices[id]=old.inputTileIndices[face];ownerVertexIndices[id]=0xffffffff;verticesByFace.set(face,id);
  }
  const indices=new Uint32Array(newT*3),inputTileIndices=new Uint8Array(newT),inputTriangleIndices=new Uint32Array(newT),
    parentFaceIndices=new Uint32Array(newT),validationInvalidated=new Uint8Array(newT).fill(1),sums=new Float64Array(newN*3);
  let out=0;
  for(let face=0;face<t;face++){
    const [a,b,c]=old.mesh.indices.subarray(face*3,face*3+3),id=verticesByFace.get(face);
    const children=id===undefined?[[a,b,c]]:[[a,b,id],[b,c,id],[c,a,id]],parentNormal=faceNormal(old.mesh.positions,[a,b,c]);
    require(old.inputTileIndices[face]<16,'input tile lineage');
    for(const child of children){
      const normal=faceNormal(positions,child);
      require(dot(normal,parentNormal)>0&&dot(normal,tileFrames[old.inputTileIndices[face]].axes[1])>0,'positive parent/tile-up child face');
      indices.set(child,out*3);inputTileIndices[out]=old.inputTileIndices[face];inputTriangleIndices[out]=old.inputTriangleIndices[face];parentFaceIndices[out]=face;out++;
      for(const vertex of child)for(let k=0;k<3;k++)sums[vertex*3+k]+=normal[k];
    }
  }
  require(out===newT,'one-shot face count');
  const beforeEdges=edgeCounts(old.mesh.indices),afterEdges=edgeCounts(indices);
  for(const [key,before]of beforeEdges){const after=afterEdges.get(key);require(after&&after.count===before.count,'unchanged original edge incidence');}
  for(const [key,edge]of afterEdges)if(!beforeEdges.has(key))require(edge.count===2&&(edge.from>=n||edge.to>=n),'new paired interior fan edges only');
  for(let id=0;id<newN;id++){
    const normal=Array.from(sums.subarray(id*3,id*3+3)),norm=Math.hypot(...normal);require(Number.isFinite(norm)&&norm>0,'finite recomputed shared normals');
    normals.set(normal.map(x=>x/norm),id*3);
  }
  const metadata=freeze({...structuredClone(old.metadata),repairAttempt:1,sourceQueries:solveQueries,failedCensusSHA256:failedSHA,
    failedFieldGeometrySHA256:oldHash,outputVertices:newN,outputTriangles:newT,invalidatedOutputTriangles:newT,
    sourceErrorValidation:'invalidated-for-all-output-triangles',centroidUVPolicy:'Original radial direction equirectangular UV',
    plannedBytesIncludingScratch:plannedBytes,worldSelfIntersectionProven:false,gpuCertified:false,runtimeAdmitted:false});
  return Object.freeze({mesh:Object.freeze({positions,normals,uvs,indices}),geographicCoordinates:geography,geometricIDs,
    ownerTileIndices,ownerVertexIndices,inputTileIndices,inputTriangleIndices,parentFaceIndices,validationInvalidated,
    frame:freeze(structuredClone(old.frame)),historicalInputReceipts:freeze(structuredClone(old.historicalInputReceipts)),metadata});
}
