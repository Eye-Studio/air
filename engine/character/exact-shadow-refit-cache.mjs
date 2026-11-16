/** Character-owned packets are borrowed read-only by upload consumers.
 * No pose clocks, approximate comparison, hashes or topology simplification.
 */
export function createExactShadowRefitCache(refit){
  if(typeof refit!=='function')throw TypeError('Shadow refit callback required');
  let previous=null,hits=0,misses=0;
  const words=value=>new Uint32Array(value.buffer,value.byteOffset,value.length);
  const equal=(value,snapshot)=>{
    if(!(value instanceof Float32Array)||value.length!==snapshot.length)return false;
    const bits=words(value);
    for(let i=0;i<bits.length;i++)if(bits[i]!==snapshot[i])return false;
    return true;
  };
  return Object.freeze({
    refit(positions,uvs,model){
      if(previous&&equal(positions,previous.positions)&&equal(uvs,previous.uvs)&&equal(model,previous.model)){
        hits++;return previous.packet;
      }
      // Failed refits can have partially changed their owned packet.
      previous=null;misses++;
      const packet=refit(positions,uvs,model);
      if([positions,uvs,model].every(v=>v instanceof Float32Array)){
        previous={positions:words(positions).slice(),uvs:words(uvs).slice(),model:words(model).slice(),packet};
      }
      return packet;
    },
    invalidate(){previous=null;},
    getStats:()=>Object.freeze({hits,misses}),
  });
}
