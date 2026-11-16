import * as f from '../engine/world/f64-reference-interval.mjs';
import {validateTerrainMeshSet} from './terrain-mesh-capture.mjs';

const p=x=>f.interval(x,x),require=(ok,message)=>{if(!ok)throw RangeError('Terrain mesh seams: '+message);};
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
function square(a){const v=f.mul(a,a);return f.interval(a.min<=0&&a.max>=0?0:Math.max(0,v.min),v.max);}
function separation(a,b){
  const squares=a.map((v,k)=>square(f.sub(v,b[k])));
  const sum=squares.reduce((s,v)=>f.add(s,v),p(0));
  return f.sqrt(f.interval(Math.max(0,sum.min),sum.max));
}
const maxBounds=a=>f.interval(Math.max(...a.map(x=>x.min)),Math.max(...a.map(x=>x.max)));
function world(tile,id){
  const {anchor,axes}=tile.frame,local=tile.mesh.positions.subarray(id*3,id*3+3);
  return [0,1,2].map(k=>f.add(p(anchor[k]),axes.reduce((sum,axis,j)=>f.add(sum,f.mul(p(axis[k]),p(local[j]))),p(0))));
}
function boundaries(entry){
  const tile=entry.tile,uv=tile.parameterCoordinates,indices=tile.mesh.indices,n=tile.metadata.vertexCount;
  const unique=new Set(),edges=new Map(),sides={north:[],east:[],south:[],west:[]};
  for(let i=0;i<n;i++){
    const key=uv[i*2]+':'+uv[i*2+1];require(!unique.has(key),'duplicate parameter vertex');unique.add(key);
  }
  for(let i=0;i<indices.length;i+=3){
    const [a,b,c]=indices.subarray(i,i+3);
    const cross=(uv[b*2]-uv[a*2])*(uv[c*2+1]-uv[a*2+1])-(uv[b*2+1]-uv[a*2+1])*(uv[c*2]-uv[a*2]);
    require(cross<0,'nondegenerate consistent parameter winding');
    for(const [a,b]of [[indices[i],indices[i+1]],[indices[i+1],indices[i+2]],[indices[i+2],indices[i]]]){
      const key=Math.min(a,b)+':'+Math.max(a,b),record=edges.get(key);
      if(record){require(record.count===1&&record.a===b&&record.b===a,'nonmanifold or same-direction edge');record.count++;}
      else edges.set(key,{a,b,count:1});
    }
  }
  for(const {a,b,count}of edges.values()){
    const ua=uv[a*2],va=uv[a*2+1],ub=uv[b*2],vb=uv[b*2+1];
    const side=ua===0&&ub===0?'west':ua===1&&ub===1?'east':va===0&&vb===0?'north':va===1&&vb===1?'south':null;
    if(count===2){require(side===null,'doubled boundary edge');continue;}
    require(side!==null,'unpaired interior edge');
    const horizontal=side==='north'||side==='south',ta=horizontal?ua:va,tb=horizontal?ub:vb;
    require(ta!==tb,'collapsed boundary parameter edge');
    sides[side].push(ta<tb?{t0:ta,t1:tb,id0:a,id1:b}:{t0:tb,t1:ta,id0:b,id1:a});
  }
  const chains={};
  for(const [side,segments]of Object.entries(sides)){
    segments.sort((a,b)=>a.t0-b.t0);require(segments.length>0&&segments[0].t0===0&&segments.at(-1).t1===1,'full boundary coverage');
    for(let i=1;i<segments.length;i++)require(segments[i-1].t1===segments[i].t0&&segments[i-1].id1===segments[i].id0,'boundary gap/overlap/disconnection');
    const nodes=[{t:0,id:segments[0].id0},...segments.map(s=>({t:s.t1,id:s.id1}))];
    chains[side]=nodes.map(node=>({...node,position:world(tile,node.id)}));
  }
  return chains;
}
function compareChains(a,b){
  const ta=new Set(a.map(n=>n.t)),tb=new Set(b.map(n=>n.t));
  const aOnly=[...ta].filter(t=>!tb.has(t)),bOnly=[...tb].filter(t=>!ta.has(t));
  const union=[...new Set([...ta,...tb])].sort((x,y)=>x-y),cursor=[0,0],distances=[];
  function at(chain,t,which){
    let i=cursor[which];while(i+1<chain.length&&chain[i+1].t<t)i++;
    cursor[which]=i;
    if(chain[i].t===t)return chain[i].position;
    if(chain[i+1].t===t)return chain[i+1].position;
    const w=f.div(f.sub(p(t),p(chain[i].t)),f.sub(p(chain[i+1].t),p(chain[i].t)));
    return chain[i].position.map((x,k)=>f.add(f.mul(x,f.sub(p(1),w)),f.mul(chain[i+1].position[k],w)));
  }
  for(const t of union)distances.push(separation(at(a,t,0),at(b,t,1)));
  // Each difference is affine between union knots. Its Euclidean norm is
  // convex, so its maximum occurs at a union-knot endpoint. Outward bounds
  // include reconstruction, interpolation, subtraction and norm arithmetic.
  return {unionKnotCount:union.length,maxSeparationMeters:maxBounds(distances),
    knotMismatch:{aOnlyCount:aOnly.length,bOnlyCount:bOnly.length,aOnlyFirst16:aOnly.slice(0,16),bOnlyFirst16:bOnly.slice(0,16)},
    matchingKnotPartition:aOnly.length===0&&bOnly.length===0};
}

/** Read-only CPU mesh geometry analysis. No field samples or seam tolerance. */
export function analyzeTerrainMeshSeams(input){
  validateTerrainMeshSet(input);
  const map=new Map(input.tiles.map(entry=>[entry.index,{entry,chains:boundaries(entry)}]));
  const neighbors=[],corners=[];
  function neighbor(aIndex,bIndex,sideA,sideB){
    const a=map.get(aIndex),b=map.get(bIndex);
    if(!a||!b){neighbors.push({a:aIndex,b:bIndex,status:'missing-tile'});return;}
    const ra=input.report.rows[aIndex],rb=input.report.rows[bIndex];
    if(sideA==='east')require(ra.longitude[1]===rb.longitude[0]&&ra.latitude[0]===rb.latitude[0]&&ra.latitude[1]===rb.latitude[1],'identical shared longitude edge domain');
    else require(ra.latitude[0]===rb.latitude[1]&&ra.longitude[0]===rb.longitude[0]&&ra.longitude[1]===rb.longitude[1],'identical shared latitude edge domain');
    neighbors.push({a:aIndex,b:bIndex,sideA,sideB,status:'analyzed',...compareChains(a.chains[sideA],b.chains[sideB])});
  }
  for(let row=0;row<4;row++)for(let col=0;col<3;col++)neighbor(row*4+col,row*4+col+1,'east','west');
  for(let row=0;row<3;row++)for(let col=0;col<4;col++)neighbor(row*4+col,(row+1)*4+col,'south','north');
  for(let row=1;row<4;row++)for(let col=1;col<4;col++){
    const ids=[(row-1)*4+col-1,(row-1)*4+col,row*4+col-1,row*4+col],entries=ids.map(i=>map.get(i));
    if(entries.some(e=>!e)){corners.push({row,column:col,tiles:ids,status:'missing-tile'});continue;}
    const positions=[entries[0].chains.south.at(-1).position,entries[1].chains.south[0].position,
      entries[2].chains.north.at(-1).position,entries[3].chains.north[0].position];
    const distances=[];for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)distances.push(separation(positions[i],positions[j]));
    corners.push({row,column:col,tiles:ids,status:'analyzed',maxSeparationMeters:maxBounds(distances)});
  }
  const analyzed=neighbors.filter(n=>n.status==='analyzed'),gaps=[...analyzed,...corners.filter(c=>c.status==='analyzed')].map(x=>x.maxSeparationMeters);
  return freeze({status:'geometry-analyzed-reference-only',neighborPairs:24,analyzedNeighborPairs:analyzed.length,
    internalCorners:9,analyzedInternalCorners:corners.filter(c=>c.status==='analyzed').length,
    neighbors,corners,maxSeparationMeters:gaps.length?maxBounds(gaps):null,
    mismatchedNeighborPartitions:analyzed.filter(n=>!n.matchingKnotPartition).length,
    unmatchedKnotOccurrences:analyzed.reduce((s,n)=>s+n.knotMismatch.aOnlyCount+n.knotMismatch.bOnlyCount,0),
    scalarSourceQueries:0,meshBoundaryTopologyValid:true,sourceAuthenticityProven:false,currentGenerationProven:false,
    seamsAccepted:false,coverageAccepted:false,continuousAccepted:false,firstRootAccepted:false,
    physicsAccepted:false,gpuCertified:false,fpsAccepted:false,runtimeAdmitted:false,
    scope:'Outward exact-real polyline separation bounds and knot mismatch diagnostics, not continuous source-field/GPU seam acceptance'});
}
