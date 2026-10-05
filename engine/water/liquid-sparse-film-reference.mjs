import {createLiquidFilmSpec,LiquidFilmAbi} from './liquid-film.mjs';
import {createLiquidFilmIndexReference} from './liquid-film-index.mjs';
import {decodePublishedGlassPose} from '../game/glass-gpu-feedback.mjs';

/** Independent CPU diagnostic packet for sparse GPU film height/slopes.
 * This samples the continuous kernel at occupied nodes; it is not optical
 * interpolation, wetting, volume calibration or production particle readback.
 */
export function createSparseFilmFieldReference(deposits,vessel,spec,options={}) {
  const physical=createLiquidFilmSpec(spec);
  const {depositCapacity,referenceCapacity,tileCapacity,nodeCapacity,pitch,tileCells=8,
    maxTotalVisits=LiquidFilmAbi.maxWork}=options;
  if(!(deposits instanceof Float32Array)||deposits.length%4)throw TypeError('packed film deposits');
  const count=deposits.length/4;
  if(!Number.isInteger(depositCapacity)||depositCapacity<1||depositCapacity>8192||count>depositCapacity
    ||!Number.isInteger(referenceCapacity)||referenceCapacity<1||referenceCapacity>32768
    ||(referenceCapacity&(referenceCapacity-1))!==0
    ||!Number.isInteger(tileCapacity)||tileCapacity<1||tileCapacity>2048
    ||!Number.isInteger(nodeCapacity)||nodeCapacity<1||nodeCapacity>1048576
    ||!Number.isInteger(maxTotalVisits)||maxTotalVisits<1||maxTotalVisits>1000000000) {
    throw RangeError('sparse film reference capacities');
  }
  decodePublishedGlassPose(vessel);
  if(!Number.isFinite(pitch)||!Number.isFinite(Math.fround(pitch))||Math.fround(pitch)<2**-126) {
    throw RangeError('sparse film pitch requires positive normal float32');
  }
  // maxVisits bounds a tile in this interface, not the whole deposit population.
  const index=createLiquidFilmIndexReference(deposits,{...physical,maxVisits:8192},
    {pitch,tileCells,maxTiles:tileCapacity,maxReferences:referenceCapacity});
  const plan=index.plan,perTile=(tileCells+1)**2,nodeCount=plan.tileCount*perTile;
  const visits=plan.referenceCount*perTile;
  let maxTileVisits=0;
  for(let i=0;i<plan.tileCount;i++)maxTileVisits=Math.max(maxTileVisits,plan.offsets[i+1]-plan.offsets[i]);
  if(nodeCount>nodeCapacity||visits>maxTotalVisits||maxTileVisits>physical.maxVisits)throw RangeError('sparse film reference work capacity');
  const words=new Uint32Array(32+tileCapacity*4+nodeCapacity*4),floats=new Float32Array(words.buffer);
  words.set([4,plan.tileCount,nodeCount,count]);
  floats.set([plan.pitch,physical.footprintM],4);words.set([tileCells,nodeCapacity],6);
  floats[8]=physical.floorY;words.set([tileCapacity,referenceCapacity,visits],10);
  words.set(new Uint32Array(vessel.buffer,vessel.byteOffset,12),16);
  const queries=new Float32Array(nodeCount*4),axis=tileCells+1;
  for(let tile=0;tile<plan.tileCount;tile++){
    const x=plan.tileCoords[tile*3],z=plan.tileCoords[tile*3+2];
    words.set([x>>>0,0,z>>>0,tile*perTile],32+tile*4);
    for(let n=0;n<perTile;n++){
      queries.set([Math.fround(plan.pitch*(x*tileCells+n%axis)),
        Math.fround(plan.pitch*(z*tileCells+Math.floor(n/axis))),0,0],(tile*perTile+n)*4);
    }
  }
  const base=32+tileCapacity*4;
  const batch=Math.min(LiquidFilmAbi.maxQueries,Math.floor(LiquidFilmAbi.maxWork/Math.max(1,maxTileVisits)));
  for(let first=0;first<nodeCount;first+=batch){
    const end=Math.min(nodeCount,first+batch),samples=index.sample(queries.slice(first*4,end*4)).samples;
    floats.set(samples,base+first*4);
  }
  let volumeM3=0;
  for(let i=2;i<deposits.length;i+=4)volumeM3+=deposits[i];
  return Object.freeze({words,queries,plan,status:Uint32Array.of(0,nodeCount,plan.tileCount,visits),volumeM3,
    scope:'CPU sparse film sample packet, not optical or physical acceptance'});
}
