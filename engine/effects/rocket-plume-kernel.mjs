const vector=(v,name)=>{
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw TypeError(`Plume ${name} requires finite vector3`);
  return v;
};
/** Packet/lifetime adapter only; web and native execute the same Rust state. */
export function createRocketPlumeKernel(RocketPlumeState,{nozzles,nominalThrustN}){
  if(typeof RocketPlumeState!=='function')throw TypeError('Rocket WASM lacks plume state; rebuild bindings');
  if(!Array.isArray(nozzles)||!nozzles.length||nozzles.length>8||!Number.isFinite(nominalThrustN)||nominalThrustN<=0){
    throw RangeError('Invalid plume authoring');
  }
  const owner=new RocketPlumeState(new Float64Array(nozzles.flatMap(n=>vector(n,'nozzle'))),nominalThrustN);
  let closed=false;
  const live=()=>{if(closed)throw Error('Rocket plume disposed');};
  return {
    advance(dt,{snapshot,attitude,wind=[0,0,0],groundRadius=null}){
      live();if(!Number.isFinite(dt)||!(snapshot instanceof Float64Array)||snapshot.length!==20
        ||groundRadius!==null&&(!Number.isFinite(groundRadius)||groundRadius<=0))throw RangeError('Invalid plume frame');
      const basis=new Float64Array(['forward','right','up'].flatMap(k=>{
        const v=attitude?.[k];return vector(v?[v.x,v.y,v.z]:null,k);
      }));
      owner.advance(dt,snapshot,basis,new Float64Array(vector(wind,'wind')),groundRadius??0);
    },
    particles(origin){
      live();const packet=owner.particles(new Float64Array(vector(origin,'origin')));
      if(!(packet instanceof Float64Array)||packet.length%9!==0||packet.length>512*9||!packet.every(Number.isFinite)){
        throw Error('Invalid plume particle packet');
      }
      const out=[];
      for(let i=0;i<packet.length;i+=9){
        if(packet[i+8]!==0&&packet[i+8]!==1)throw Error('Invalid plume particle kind');
        out.push({position:Array.from(packet.subarray(i,i+3)),radius:packet[i+3],color:Array.from(packet.subarray(i+4,i+7)),
          opacity:packet[i+7],kind:packet[i+8]===1?'smoke':'flame'});
      }
      return out;
    },
    counts(){live();const [smoke,flame]=owner.counts();return {smoke,flame};},
    clear(){live();owner.clear();},
    dispose(){if(closed)return;closed=true;owner.free();},
  };
}
