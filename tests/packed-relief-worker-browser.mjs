import {createBrowserPackedReliefPreparation} from '../env/browser/packed-relief-preparation.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.addEventListener('click',async()=>{
  button.disabled=true;output.textContent='Loading retained input';let owner,timer;
  try{
    const root='../.air-agents/packed-relief-worker-browser-20261115/';
    const load=async name=>{const r=await fetch(root+name);if(!r.ok)throw Error(name+': HTTP '+r.status);return r;};
    const descriptor=await (await load('descriptor.json')).json(),buffer=await (await load('packet.bin')).arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),x=>x.toString(16).padStart(2,'0')).join('');
    if(hash!==descriptor.packetSHA256)throw Error('Fixture packet mismatch');
    const packet=new Float32Array(buffer),packetBytes=packet.byteLength;
    owner=createBrowserPackedReliefPreparation();let heartbeats=0,last=performance.now(),maxGapMs=0;
    timer=setInterval(()=>{const now=performance.now();maxGapMs=Math.max(maxGapMs,now-last);last=now;heartbeats++;},16);
    output.textContent='Preparing in module worker';const started=performance.now();
    const ticket=owner.request({packet,frame:descriptor.frame,latitude:descriptor.latitude,longitude:descriptor.longitude});
    const completion=await ticket.promise,elapsedMs=performance.now()-started;
    if(completion.status!=='ready')throw Error(JSON.stringify(completion));
    const ready=owner.takeReady(),r=ready.result;
    const accepted=ready.generation===ticket.generation&&r.tile.metadata.triangleCount===16974
      &&r.totalSampleCalls===246359&&r.validation.aboveTarget===0&&packet.byteLength===packetBytes
      &&r.runtimeAdmitted===false&&r.gpuCertified===false&&r.tile.mesh.positions instanceof Float64Array;
    output.textContent=JSON.stringify({accepted,secureContext:isSecureContext,userAgent:navigator.userAgent,
      packetSHA256:hash,packetBytes,callerPacketStillOwned:packet.byteLength===packetBytes,
      triangles:r.tile.metadata.triangleCount,sampleCalls:r.totalSampleCalls,holdout:r.validation,
      generation:ready.generation,elapsedMs,heartbeats,maxGapMs,
      scope:'Browser module-worker and CPU transfer only; no GPU, image or FPS acceptance.'},null,2);
  }catch(e){output.textContent=JSON.stringify({accepted:false,error:String(e?.message??e)});}
  finally{clearInterval(timer);owner?.dispose();button.disabled=false;}
});
