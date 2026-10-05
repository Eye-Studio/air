import {createLiquidFilmSpec,packLiquidFilmParameters,sampleLiquidFilmReference,LiquidFilmAbi} from './liquid-film.mjs';
import {planLiquidSupportTiles} from './liquid-sparse-support.mjs';

/** CPU oracle for indexed film evaluation. Production stays GPU resident.
 * The index only removes contributors whose compact support cannot reach a query;
 * it never changes the height kernel, volume assignment or derivative method.
 */
export function createLiquidFilmIndexReference(deposits,spec,options={}) {
  if(!(deposits instanceof Float32Array)||deposits.length%4)throw TypeError('packed film deposits');
  const frozen=deposits.slice(),physical=createLiquidFilmSpec(spec),count=frozen.length/4;
  packLiquidFilmParameters(1,count,physical);
  const plan=planLiquidSupportTiles({positions:frozen,count,pitch:options.pitch,
    supportRadius:physical.footprintM,tileCells:options.tileCells??8,
    maxTiles:options.maxTiles??2048,maxReferences:options.maxReferences??32768,planarFilm:true});
  const lookup=new Map();
  for(let i=0;i<plan.tileCount;i++)lookup.set(`${plan.tileCoords[3*i]},${plan.tileCoords[3*i+2]}`,
    plan.indices.slice(plan.offsets[i],plan.offsets[i+1]));
  const coordinate=i=>Math.fround(plan.pitch*i);
  const tile=value=>{
    let i=Math.floor(value/plan.pitch);
    const limit=0x7fffff-plan.tileCells-2;
    if(!Number.isSafeInteger(i)||Math.abs(i)>limit+4)throw RangeError('film query lattice range');
    for(let attempt=0;attempt<4;attempt++){
      const a=coordinate(i),b=coordinate(i+1);
      if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)throw RangeError('film query lattice collapse');
      if(a>value)i--;else if(b<=value)i++;else{
        if(Math.abs(i)>limit)throw RangeError('film query lattice range');
        return Math.floor(i/plan.tileCells);
      }
    }
    throw RangeError('film query lattice correction');
  };
  let volumeM3=0,minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
  for(let i=0;i<frozen.length;i+=4){
    volumeM3+=frozen[i+2];
    minX=Math.min(minX,frozen[i]-physical.footprintM);maxX=Math.max(maxX,frozen[i]+physical.footprintM);
    minZ=Math.min(minZ,frozen[i+1]-physical.footprintM);maxZ=Math.max(maxZ,frozen[i+1]+physical.footprintM);
  }
  return Object.freeze({
    // Exposed diagnostic arrays do not alias the index used for sampling.
    plan:Object.freeze({...plan,tileCoords:plan.tileCoords.slice(),offsets:plan.offsets.slice(),indices:plan.indices.slice()}),
    sample(queries){
      if(!(queries instanceof Float32Array)||queries.length%4)throw TypeError('packed film queries');
      packLiquidFilmParameters(queries.length/4,0,physical);
      const samples=new Float64Array(queries.length);let visits=0;
      for(let i=0;i<queries.length;i+=4){
        const query=queries.slice(i,i+4);
        // Use the authoritative admission rules even for an empty/outside tile.
        sampleLiquidFilmReference(query,new Float32Array(),physical);
        if(count===0||query[0]<minX||query[0]>maxX||query[1]<minZ||query[1]>maxZ)continue;
        const ids=lookup.get(`${tile(query[0])},${tile(query[1])}`)??[];
        if(ids.length>physical.maxVisits||ids.length>LiquidFilmAbi.maxWork-visits)throw RangeError('film indexed work capacity');
        visits+=ids.length;
        const local=new Float32Array(ids.length*4);
        for(let j=0;j<ids.length;j++)local.set(frozen.subarray(ids[j]*4,ids[j]*4+4),j*4);
        samples.set(sampleLiquidFilmReference(query,local,physical).samples,i);
      }
      return Object.freeze({samples,visits,volumeM3,scope:'indexed CPU film oracle, not optical or physical acceptance'});
    },
  });
}
