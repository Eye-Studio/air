const vector=(v,name)=>{
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw TypeError(`Plume ${name} requires finite vector3`);
  return v;
};
/** Packet/lifetime adapter only; web and native execute the same Rust state. */
export function createRocketPlumeKernel(RocketPlumeState,{nozzles,nominalThrustN,persistentSmoke=false}){
  if(typeof RocketPlumeState!=='function')throw TypeError('Rocket WASM lacks plume state; rebuild bindings');
  if(typeof persistentSmoke!=='boolean')throw TypeError('Explicit persistent smoke policy required');
  if(!Array.isArray(nozzles)||!nozzles.length||nozzles.length>8||!Number.isFinite(nominalThrustN)||nominalThrustN<=0){
    throw RangeError('Invalid plume authoring');
  }
  const owner=new RocketPlumeState(new Float64Array(nozzles.flatMap(n=>vector(n,'nozzle'))),nominalThrustN);
  if(typeof owner.lights!=='function'){owner.free();throw TypeError('Rocket WASM lacks plume lights; rebuild bindings');}
  if(typeof owner.shade_particles_in_air!=='function'||typeof owner.enable_persistent_smoke!=='function'){
    owner.free();throw TypeError('Rocket WASM lacks smoke lighting; rebuild bindings');
  }
  if(persistentSmoke)owner.enable_persistent_smoke();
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
    shadeParticles(particles,lights,origin,bodyRadius,frame){
      live();
      const rows=new Float64Array(particles.flatMap(p=>[...p.position,p.radius,...p.color,p.opacity,p.kind==='smoke'?1:0]));
      const sources=new Float64Array(lights.flatMap(l=>[...l.p0,l.radius,...l.p1,l.emission,...l.color,0]));
      const sun=vector([frame.sunDir.x,frame.sunDir.y,frame.sunDir.z],'smoke Sun');
      const air=frame.enableAtmosphere?new Float64Array([frame.atmosphereThickness??1,frame.atmosphereDensity??1]):new Float64Array();
      const result=owner.shade_particles_in_air(rows,sources,new Float64Array(vector(origin,'smoke origin')),bodyRadius,
        new Float64Array(sun),frame.enableSun?frame.sunIntensity:0,air);
      if(!(result instanceof Float64Array)||result.length!==particles.length*9||!result.every(Number.isFinite))throw Error('Invalid shaded plume packet');
      return particles.map((p,i)=>({...p,position:Array.from(result.slice(i*9,i*9+3)),color:Array.from(result.slice(i*9+4,i*9+7))}));
    },
    lights(origin,bodyRadius){
      live();const packet=owner.lights(new Float64Array(vector(origin,'light origin')),bodyRadius);
      if(!(packet instanceof Float64Array)||packet.length%12!==0||packet.length>8*12||!packet.every(Number.isFinite))
        throw Error('Invalid plume light packet');
      const lights=[];
      for(let i=0;i<packet.length;i+=12){
        if(packet[i+3]<=0||packet[i+7]<0||packet[i+11]!==0||packet.slice(i+8,i+11).some(v=>v<0))throw Error('Invalid plume light fields');
        lights.push({p0:Array.from(packet.slice(i,i+3)),radius:packet[i+3],p1:Array.from(packet.slice(i+4,i+7)),
          emission:packet[i+7],color:Array.from(packet.slice(i+8,i+11))});
      }
      return lights;
    },
    counts(){live();const [smoke,flame]=owner.counts();return {smoke,flame};},
    clear(){live();owner.clear();},
    dispose(){if(closed)return;closed=true;owner.free();},
  };
}
