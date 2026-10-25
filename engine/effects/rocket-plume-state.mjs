const add=(a,b)=>a.map((v,i)=>v+b[i]);
const scale=(a,s)=>a.map(v=>v*s);
const xyz=v=>[v.x,v.y,v.z];
/** Bounded visual particles, not combustion/fluid physics. Birth uses shared engine effects. */
export function createRocketPlumeState({nozzles,maxSmoke=192,smokePerSecond=30,lifetime=6,nominalThrustN=1}={}){
  if(!Array.isArray(nozzles)||!nozzles.length||nozzles.length>8
    ||nozzles.some(n=>!Array.isArray(n)||n.length!==3||!n.every(Number.isFinite))
    ||!Number.isInteger(maxSmoke)||maxSmoke<0||maxSmoke>384
    ||!Number.isFinite(smokePerSecond)||smokePerSecond<0||smokePerSecond>240
    ||!Number.isFinite(lifetime)||lifetime<=0||lifetime>30
    ||!Number.isFinite(nominalThrustN)||nominalThrustN<=0)throw RangeError('Invalid plume budget');
  nozzles=nozzles.map(n=>n.slice());let smoke=[],carry=0,time=0,serial=0,last=null;
  function nozzlePosition(snapshot,attitude,nozzle){
    return add([...snapshot.slice(1,4)],add(scale(xyz(attitude.right),nozzle[0]),
      add(scale(xyz(attitude.forward),nozzle[1]),scale(xyz(attitude.up),-nozzle[2]))));
  }
  return {
    advance(dt,{snapshot,attitude,wind=[0,0,0],groundRadius=null}){
      if(!Number.isFinite(dt)||dt<0||dt>.25+1e-12||!(snapshot instanceof Float64Array)||snapshot.length!==20
        ||snapshot[0]!==1||![...snapshot.slice(1,17)].every(Number.isFinite)
        ||!Array.isArray(wind)||wind.length!==3||!wind.every(Number.isFinite)
        ||groundRadius!==null&&(!Number.isFinite(groundRadius)||groundRadius<=0)
        ||['forward','right','up'].some(key=>!attitude?.[key]||!xyz(attitude[key]).every(Number.isFinite)))throw RangeError('Invalid plume frame');
      time+=dt;const position=[...snapshot.slice(1,4)],direction=[...snapshot.slice(7,10)],velocity=[...snapshot.slice(4,7)];
      const norm=Math.hypot(...position),radial=position.map(v=>v/Math.max(norm,1));
      smoke=smoke.filter(p=>(p.age+=dt)<lifetime);
      for(const p of smoke){
        p.position=add(p.position,scale(p.velocity,dt));p.radius+=dt*.8;
        if(groundRadius!==null){
          const distance=Math.hypot(...p.position);
          if(distance<groundRadius+p.radius){
            const normal=scale(p.position,1/Math.max(distance,1));
            p.position=scale(normal,groundRadius+p.radius);
            const inward=Math.min(0,p.velocity.reduce((s,v,i)=>s+v*normal[i],0));
            p.velocity=add(p.velocity,scale(normal,3-inward));
          }
        }
      }
      const active=snapshot[13]===1&&snapshot[11]>0;
      if(active&&snapshot[14]>0){
        carry+=dt*smokePerSecond;const count=Math.floor(carry);carry-=count;
        for(let i=0;i<count&&smoke.length<maxSmoke;i++){
          const index=serial++%nozzles.length;
          smoke.push({position:nozzlePosition(snapshot,attitude,nozzles[index]),
            velocity:add(velocity,add(scale(direction,-12),add(wind,scale(radial,3)))),age:0,radius:.7,
            opacity:.22*Math.min(1,snapshot[14])});
        }
      }else carry=0;
      last={snapshot:snapshot.slice(),attitude:structuredClone(attitude),active};
    },
    particles(renderOrigin){
      if(!Array.isArray(renderOrigin)||renderOrigin.length!==3||!renderOrigin.every(Number.isFinite))throw RangeError('Invalid plume render origin');
      const rebase=p=>p.map((v,i)=>v-renderOrigin[i]);
      const particles=smoke.map(p=>({position:rebase(p.position),radius:p.radius,color:[.55,.58,.62],
        opacity:p.opacity*Math.pow(1-p.age/lifetime,2),kind:'smoke'}));
      if(last?.active){
        const direction=[...last.snapshot.slice(7,10)];
        const power=Math.min(1,last.snapshot[11]/nominalThrustN),extent=Math.sqrt(power);
        // Overlapping kernels form a continuous jet, not disconnected glowing beads.
        for(const nozzle of nozzles)for(let i=0;i<16;i++){
          const fraction=(i+.5)/16,flicker=.96+.04*Math.sin(time*70+i*2.1);
          const p=add(nozzlePosition(last.snapshot,last.attitude,nozzle),scale(direction,-fraction*14*extent*flicker));
          particles.push({position:rebase(p),radius:(.85+fraction*1.2)*(.5+.5*extent)*flicker,
            color:[5*(1-fraction*.6),2*(1-fraction*.9),.15*(1-fraction)],
            opacity:(1-fraction)*.85*power,kind:'flame'});
        }
      }
      return particles;
    },
    counts(){return {smoke:smoke.length,flame:last?.active?nozzles.length*16:0};},
    clear(){smoke=[];last=null;carry=0;time=0;serial=0;},
  };
}
