import {planLiquidSupportTiles} from '../engine/water/liquid-sparse-support.mjs';
import {packSparseOracle} from './liquid-sparse-oracle.mjs';

/** Structurally coherent but semantically wrong plans for GPU negative controls. */
export function filmCoverageNegativeControl(deposits,options,kind) {
  const count=deposits.length/4;
  let planned=deposits;
  if(kind==='missing-deposit') {
    if(count<2)throw RangeError('missing-deposit control requires two deposits');
    planned=deposits.slice(0,-4);
  }else if(kind==='stale-placement') {
    planned=deposits.slice();
    for(let i=0;i<planned.length;i+=4)planned[i]=Math.fround(planned[i]-.4);
  }
  const plan=planLiquidSupportTiles({...options,positions:planned,count:planned.length/4,
    maxTiles:options.tileCapacity,maxReferences:options.referenceCapacity});
  let altered={...plan,count};
  if(kind==='missing-tile'||kind==='extra-tile') {
    const tiles=[];
    for(let i=0;i<plan.tileCount;i++) {
      if(kind==='missing-tile'&&i===Math.floor(plan.tileCount/2))continue;
      tiles.push({coord:[...plan.tileCoords.slice(i*3,i*3+3)],ids:[...plan.indices.slice(plan.offsets[i],plan.offsets[i+1])]});
    }
    if(kind==='extra-tile')tiles.push({coord:[0,0,128],ids:[0]});
    tiles.sort((a,b)=>a.coord[2]-b.coord[2]||a.coord[1]-b.coord[1]||a.coord[0]-b.coord[0]);
    const indices=[],coords=[],offsets=[];
    for(const tile of tiles){offsets.push(indices.length);indices.push(...tile.ids);coords.push(...tile.coord);}
    offsets.push(indices.length);
    altered={...altered,tileCount:tiles.length,referenceCount:indices.length,
      tileCoords:Int32Array.from(coords),indices:Uint32Array.from(indices),offsets:Uint32Array.from(offsets)};
  }else if(kind==='wrong-id'){
    if(count!==2)throw RangeError('wrong-id control requires two disjoint deposits');
    altered={...altered,indices:Uint32Array.from(plan.indices,id=>1-id)};
  }else if(kind!=='missing-deposit'&&kind!=='stale-placement')throw RangeError('unknown coverage control');
  return Object.freeze({words:packSparseOracle(altered,options),
    status:Uint32Array.of(0,altered.tileCount,altered.referenceCount,count),plan:altered});
}
