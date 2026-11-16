const MAX_TRIANGLES=32768,MAX_BYTES=64*1024*1024;
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming terrain: '+message);};
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const shared=v=>typeof SharedArrayBuffer!=='undefined'&&v?.buffer instanceof SharedArrayBuffer;
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((s,x,k)=>s+x*b[k],0);
const edgeKey=(a,b)=>Math.min(a,b)+':'+Math.max(a,b);
const winding=(a,b,c)=>(b.u-a.u)*(c.v-a.v)-(b.v-a.v)*(c.u-a.u);
function historyCopy(value){
  let nodes=0,chars=0;
  function copy(v,depth){
    require(++nodes<=100000&&depth<=24,'bounded historical metadata');
    if(v===null||typeof v==='boolean')return v;
    if(typeof v==='number'){require(Number.isFinite(v),'finite historical number');return v;}
    if(typeof v==='string'){chars+=v.length;require(chars<=1024*1024,'historical string cap');return v;}
    require(v&&typeof v==='object'&&(Array.isArray(v)||Object.getPrototypeOf(v)===Object.prototype),'plain historical metadata');
    if(Array.isArray(v)){require(Object.keys(v).length===v.length,'dense history array');return v.map(x=>copy(x,depth+1));}
    const out={};for(const [key,x]of Object.entries(v)){chars+=key.length;require(chars<=1024*1024,'historical key cap');out[key]=copy(x,depth+1);}return out;
  }
  return freeze(copy(value,0));
}
function boundarySide(a,b){
  return a.u===0&&b.u===0?'west':a.u===1&&b.u===1?'east':a.v===0&&b.v===0?'north':a.v===1&&b.v===1?'south':null;
}
const sideT=(p,side)=>side==='west'||side==='east'?p.v:p.u;
function lowerBound(a,t){let l=0,r=a.length;while(l<r){const m=(l+r)>>1;if(a[m].t<=t)l=m+1;else r=m;}return l;}

/** Capture-only GEOMETRY CHANGE. Own output arrays; immutable metadata.
 * No field queries, source solves, skirts, receipts-as-certificates or runtime
 * integration. F64 shared coordinates are deterministic computed values, not
 * exact-real source positions. World self-intersection remains unproved.
 */
export function conformTerrainBoundaries({tiles,extents,...extra}={}){
  require(Object.keys(extra).length===0&&Array.isArray(tiles)&&tiles.length===16
    &&Array.isArray(extents)&&extents.length===16,'exactly sixteen tiles and explicit extents; fixed caps');
  const ordered=new Array(16),domains=new Array(16);let inputTriangles=0,inputVertices=0,inputBytes=0;
  for(const e of extents){
    require(Number.isInteger(e?.index)&&e.index>=0&&e.index<16&&!domains[e.index],'unique extent index');
    for(const key of ['latitude','longitude'])require(Array.isArray(e[key])&&e[key].length===2
      &&Array.from(e[key]).every(Number.isFinite)&&e[key][0]<e[key][1],'ordered finite extent');
    require(e.latitude[0]>=-85&&e.latitude[1]<=85&&e.longitude[0]>=-180&&e.longitude[1]<=180,'nonpolar nonwrapping extents');
    domains[e.index]={latitude:e.latitude.slice(),longitude:e.longitude.slice()};
  }
  for(const entry of tiles){
    const i=entry?.index,tile=entry?.tile,n=tile?.mesh?.positions?.length/3,t=tile?.mesh?.indices?.length/3;
    require(Number.isInteger(i)&&i>=0&&i<16&&!ordered[i]&&entry.row===Math.floor(i/4)&&entry.column===i%4,'unique tile/row/column');
    require(Number.isInteger(n)&&n>=3&&n<=65536&&Number.isInteger(t)&&t>0&&t<=MAX_TRIANGLES
      &&n<=3*t,'bounded referenced input counts/triangle cap');
    const arrays=[[tile.mesh.positions,Float64Array,n*3],[tile.mesh.normals,Float32Array,n*3],
      [tile.mesh.uvs,Float32Array,n*2],[tile.mesh.indices,Uint32Array,t*3],[tile.parameterCoordinates,Float64Array,n*2]];
    for(const [a,type,length]of arrays){require(a instanceof type&&!shared(a)&&a.length===length,'owned typed input stream');inputBytes+=a.byteLength;}
    if(tile.triangleErrorLimits!==undefined){require(tile.triangleErrorLimits instanceof Float64Array
      &&!shared(tile.triangleErrorLimits)&&tile.triangleErrorLimits.length===t,'historical limit stream');inputBytes+=tile.triangleErrorLimits.byteLength;}
    inputTriangles+=t;inputVertices+=n;require(inputTriangles<=MAX_TRIANGLES&&inputVertices<=3*MAX_TRIANGLES
      &&inputBytes<=MAX_BYTES,'input total geometry caps');
    require(vector(tile.frame?.anchor)&&Array.isArray(tile.frame.axes)&&tile.frame.axes.length===3&&tile.frame.axes.every(vector),'finite tile frame');
    for(let a=0;a<3;a++)for(let b=0;b<3;b++)require(Math.abs(dot(tile.frame.axes[a],tile.frame.axes[b])-(a===b?1:0))<=1e-10,'orthonormal input frame');
    require(dot(cross(tile.frame.axes[0],tile.frame.axes[1]),tile.frame.axes[2])>0,'right-handed input frame');
    ordered[i]={entry,tile,n,t,row:Math.floor(i/4),column:i%4,domain:domains[i],nodes:[],edges:new Map(),sides:{north:[],east:[],south:[],west:[]}};
  }
  for(let i=0;i<16;i++){
    const a=domains[i];
    if(i%4<3){const b=domains[i+1];require(a.longitude[1]===b.longitude[0]&&a.latitude[0]===b.latitude[0]&&a.latitude[1]===b.latitude[1],'shared longitude domain');}
    if(i<12){const b=domains[i+4];require(a.latitude[0]===b.latitude[1]&&a.longitude[0]===b.longitude[0]&&a.longitude[1]===b.longitude[1],'shared latitude domain');}
  }
  const anchor=ordered[0].tile.frame.anchor.slice(),registry=new Map(),vertices=[],histories=[];
  let displacedSourceVertices=0,maxObservedDisplacementMeters=0;
  function register(key,record){
    if(registry.has(key))return registry.get(key);
    const id=vertices.length;registry.set(key,id);vertices.push(record);return id;
  }
  // Ascending source tile/vertex order is the global ownership tie-break,
  // including all four incident tiles at a lattice corner.
  for(let index=0;index<16;index++){
    const data=ordered[index],{tile,n,row,column,domain}=data,seen=new Set();
    histories.push(historyCopy({index,errorPolicyKey:data.entry.errorPolicyKey??null,
      metadata:tile.metadata??null,validation:data.entry.validation??null,
      oldTriangleErrorLimits:tile.triangleErrorLimits?Array.from(tile.triangleErrorLimits):null}));
    for(let id=0;id<n;id++){
      const u=tile.parameterCoordinates[id*2],v=tile.parameterCoordinates[id*2+1];
      require(Number.isFinite(u)&&Number.isFinite(v)&&u>=0&&u<=1&&v>=0&&v<=1,'unit parameter coordinate');
      const param=u+':'+v;require(!seen.has(param),'unique tile parameter vertex');seen.add(param);
      const local=Array.from(tile.mesh.positions.subarray(id*3,id*3+3));
      require(local.every(Number.isFinite)&&Array.from(tile.mesh.normals.subarray(id*3,id*3+3)).every(Number.isFinite)
        &&Array.from(tile.mesh.uvs.subarray(id*2,id*2+2)).every(Number.isFinite),'finite captured attributes');
      const world=[0,1,2].map(k=>tile.frame.anchor[k]+tile.frame.axes.reduce((s,a,j)=>s+a[k]*local[j],0));
      const position=world.map((x,k)=>x-anchor[k]);require(position.every(Number.isFinite),'finite shared-frame reconstruction');
      const corner=(u===0||u===1)&&(v===0||v===1);
      let key='T:'+index+':'+id;
      if(corner)key='C:'+(column+u)+':'+(row+v);
      else if(u===0&&column>0||u===1&&column<3)key='V:'+(column+u)+':'+row+':'+v;
      else if(v===0&&row>0||v===1&&row<3)key='H:'+(row+v)+':'+column+':'+u;
      const geom=register(key,{position,uv:Array.from(tile.mesh.uvs.subarray(id*2,id*2+2)),
        geography:[domain.longitude[0]+(domain.longitude[1]-domain.longitude[0])*u,
          domain.latitude[1]-(domain.latitude[1]-domain.latitude[0])*v],gx:column+u,gy:row+v,ownerTile:index,ownerVertex:id});
      const canonical=vertices[geom].position,displacement=Math.hypot(...position.map((x,k)=>x-canonical[k]));
      require(Number.isFinite(displacement),'finite displacement');
      if(displacement!==0){displacedSourceVertices++;maxObservedDisplacementMeters=Math.max(maxObservedDisplacementMeters,displacement);}
      data.nodes.push({u,v,key,geom});
    }
    const used=new Set(),ids=tile.mesh.indices;
    for(let i=0;i<ids.length;i+=3){
      const abc=Array.from(ids.subarray(i,i+3));require(abc.every(x=>x<n),'input index bounds');abc.forEach(x=>used.add(x));
      require(winding(...abc.map(x=>data.nodes[x]))<0,'consistent nonzero input parameter faces');
      for(let j=0;j<3;j++){
        const a=abc[j],b=abc[(j+1)%3],key=edgeKey(a,b),old=data.edges.get(key);
        if(old){require(old.count===1&&old.a===b&&old.b===a,'input edge incidence');old.count++;}
        else data.edges.set(key,{a,b,count:1,insertions:[]});
      }
    }
    require(used.size===n,'no unreferenced captured vertices');
    for(const edge of data.edges.values()){
      const a=data.nodes[edge.a],b=data.nodes[edge.b],side=boundarySide(a,b);
      if(edge.count===2){require(side===null,'doubled input boundary');continue;}
      require(side!==null,'unpaired input interior edge');
      const ta=sideT(a,side),tb=sideT(b,side);require(ta!==tb,'nonzero boundary interval');
      data.sides[side].push({edge,t0:Math.min(ta,tb),t1:Math.max(ta,tb),a:ta<tb?a:b,b:ta<tb?b:a});
    }
    for(const list of Object.values(data.sides)){
      list.sort((a,b)=>a.t0-b.t0);require(list.length>0&&list[0].t0===0&&list.at(-1).t1===1,'full boundary chain');
      for(let j=1;j<list.length;j++)require(list[j-1].t1===list[j].t0&&list[j-1].b.geom===list[j].a.geom,'boundary chain connectivity');
    }
  }
  const mergedSourceVertices=inputVertices-vertices.length;
  let addedBoundaryReferences=0;
  function share(a,sideA,b,sideB){
    const nodes=new Map();
    for(const data of [a,b])for(const segment of data.sides[data===a?sideA:sideB])
      for(const [t,node]of [[segment.t0,segment.a],[segment.t1,segment.b]]){
        if(nodes.has(t))require(nodes.get(t).geom===node.geom,'canonical edge identity');else nodes.set(t,node);
      }
    const union=[...nodes].map(([t,node])=>({t,geom:node.geom})).sort((a,b)=>a.t-b.t);
    for(const [data,side]of [[a,sideA],[b,sideB]])for(const segment of data.sides[side]){
      const insertion=[];
      for(let j=lowerBound(union,segment.t0);j<union.length&&union[j].t<segment.t1;j++){
        const {t,geom}=union[j];insertion.push({geom,u:side==='west'?0:side==='east'?1:t,v:side==='north'?0:side==='south'?1:t});
      }
      if(sideT(data.nodes[segment.edge.a],side)>sideT(data.nodes[segment.edge.b],side))insertion.reverse();
      segment.edge.insertions=insertion;addedBoundaryReferences+=insertion.length;
      require(addedBoundaryReferences<=MAX_TRIANGLES*3,'bounded boundary insertion plan');
    }
  }
  for(let row=0;row<4;row++)for(let col=0;col<3;col++)share(ordered[row*4+col],'east',ordered[row*4+col+1],'west');
  for(let row=0;row<3;row++)for(let col=0;col<4;col++)share(ordered[row*4+col],'south',ordered[(row+1)*4+col],'north');
  const faces=[];let centroids=0,splitInputTriangles=0;
  function face(a,b,c,tile,triangle){
    require(winding(a,b,c)<0,'strict interior centroid/nonzero output parameter face');
    require(faces.length<MAX_TRIANGLES,'output triangle cap');faces.push({ids:[a.geom,b.geom,c.geom],tile,triangle});
  }
  for(let index=0;index<16;index++){
    const data=ordered[index],ids=data.tile.mesh.indices;
    for(let i=0;i<ids.length;i+=3){
      const abc=Array.from(ids.subarray(i,i+3)),polygon=[];
      for(let k=0;k<3;k++){
        const a=abc[k],b=abc[(k+1)%3],edge=data.edges.get(edgeKey(a,b));polygon.push(data.nodes[a]);
        polygon.push(...(edge.a===a?edge.insertions:edge.insertions.slice().reverse()));
      }
      if(polygon.length===3){face(...polygon,index,i/3);continue;}
      require(faces.length+polygon.length<=MAX_TRIANGLES,'output triangle cap before fan');
      const corners=abc.map(id=>data.nodes[id]),u=corners.reduce((s,x)=>s+x.u,0)/3,v=corners.reduce((s,x)=>s+x.v,0)/3;
      const source=corners.map(x=>vertices[x.geom]),position=[0,1,2].map(k=>source.reduce((s,x)=>s+x.position[k]/3,0));
      require(position.every(Number.isFinite),'finite centroid geometry');
      const geom=vertices.length;vertices.push({position,uv:[0,1].map(k=>source.reduce((s,x)=>s+x.uv[k]/3,0)),
        geography:[data.domain.longitude[0]+(data.domain.longitude[1]-data.domain.longitude[0])*u,
          data.domain.latitude[1]-(data.domain.latitude[1]-data.domain.latitude[0])*v],gx:data.column+u,gy:data.row+v,
        ownerTile:index,ownerVertex:0xffffffff});centroids++;splitInputTriangles++;
      for(let j=0;j<polygon.length;j++)face({u,v,geom},polygon[j],polygon[(j+1)%polygon.length],index,i/3);
    }
  }
  // Includes all output typed streams plus the F64 normal-accumulation scratch.
  const plannedBytes=vertices.length*93+faces.length*18;
  require(plannedBytes<=MAX_BYTES,'output/scratch geometry byte cap before allocation');
  const positions=new Float64Array(vertices.length*3),normals=new Float32Array(vertices.length*3),uvs=new Float32Array(vertices.length*2),
    geography=new Float64Array(vertices.length*2),geometricIDs=new Uint32Array(vertices.length),
    ownerTileIndices=new Uint8Array(vertices.length),ownerVertexIndices=new Uint32Array(vertices.length),
    indices=new Uint32Array(faces.length*3),inputTileIndices=new Uint8Array(faces.length),inputTriangleIndices=new Uint32Array(faces.length),
    validationInvalidated=new Uint8Array(faces.length).fill(1),sums=new Float64Array(vertices.length*3);
  vertices.forEach((record,id)=>{positions.set(record.position,id*3);uvs.set(record.uv,id*2);geography.set(record.geography,id*2);
    geometricIDs[id]=id;ownerTileIndices[id]=record.ownerTile;ownerVertexIndices[id]=record.ownerVertex;});
  const edges=new Map(),uniqueFaces=new Set();
  faces.forEach((face,i)=>{
    const [a,b,c]=face.ids,points=face.ids.map(id=>vertices[id].position),ab=points[1].map((x,k)=>x-points[0][k]),ac=points[2].map((x,k)=>x-points[0][k]),normal=cross(ab,ac);
    require(normal.every(Number.isFinite)&&Number.isFinite(Math.hypot(...normal))&&Math.hypot(...normal)>0,'finite nonzero world face');
    require(dot(normal,ordered[face.tile].tile.frame.axes[1])>0,'no world-normal inversion');
    const key=face.ids.slice().sort((a,b)=>a-b).join(':');require(!uniqueFaces.has(key),'unique output face');uniqueFaces.add(key);
    indices.set(face.ids,i*3);inputTileIndices[i]=face.tile;inputTriangleIndices[i]=face.triangle;
    for(const id of face.ids)for(let k=0;k<3;k++)sums[id*3+k]+=normal[k];
    for(const [from,to]of [[a,b],[b,c],[c,a]]){
      const key=edgeKey(from,to),old=edges.get(key);
      if(old){require(old.count===1&&old.a===to&&old.b===from,'unique opposite output edge incidence');old.count++;}
      else edges.set(key,{a:from,b:to,count:1});
    }
  });
  for(const {a,b,count}of edges.values())if(count===1){
    const x=vertices[a],y=vertices[b];require([0,4].some(k=>x.gx===k&&y.gx===k||x.gy===k&&y.gy===k),'no unmatched interior output edge/T-junction');
  }
  vertices.forEach((_,i)=>{const n=Array.from(sums.subarray(i*3,i*3+3)),length=Math.hypot(...n);
    require(Number.isFinite(length)&&length>0,'finite shared normal');normals.set(n.map(x=>x/length),i*3);});
  const metadata=freeze({inputVertices,inputTriangles,outputVertices:vertices.length,outputTriangles:faces.length,
    mergedSourceVertices,displacedSourceVertices,maxObservedDisplacementMeters,addedBoundaryReferences,
    addedGeometricVertices:centroids,splitInputTriangles,addedTriangles:faces.length-inputTriangles,
    invalidatedInputTriangles:inputTriangles,invalidatedOutputTriangles:faces.length,plannedBytesIncludingScratch:plannedBytes,
    byteCapScope:'Typed geometry streams plus normal scratch; JS plans separately bounded by referenced vertices/face caps',
    maxTriangles:MAX_TRIANGLES,maxGeometryBytes:MAX_BYTES,neighborPairs:24,internalFourTileCorners:9,
    normalPolicy:'Global area-weighted smooth normals across shared geometric vertices',
    uvPolicy:'Lowest captured owner UV; fan centroid interpolates three canonical corner UVs',
    sourceErrorValidation:'invalidated-for-all-output-triangles',sourceQueries:0,geometryChanged:true,
    referenceOnly:true,sourceAuthenticityProven:false,currentGenerationProven:false,worldSelfIntersectionProven:false,
    seamsAccepted:false,coverageAccepted:false,continuousAccepted:false,firstRootAccepted:false,physicsAccepted:false,
    gpuCertified:false,runtimeAdmitted:false,fpsAccepted:false,interiorErrorCertified:false});
  return Object.freeze({mesh:Object.freeze({positions,normals,uvs,indices}),geographicCoordinates:geography,geometricIDs,
    ownerTileIndices,ownerVertexIndices,inputTileIndices,inputTriangleIndices,validationInvalidated,
    frame:freeze({anchor,axes:[[1,0,0],[0,1,0],[0,0,1]]}),historicalInputReceipts:Object.freeze(histories),metadata});
}
