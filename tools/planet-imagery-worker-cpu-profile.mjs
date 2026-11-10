import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {createCompositeFixture,CASES} from './planet-imagery-composite-cpu-profile.mjs';
import {composeDetailInWorker} from '../env/browser/planet-detail-compositor-port.mjs';
import {bundlePlanetDetailWorker} from './planet-detail-worker-build.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const fixture=createCompositeFixture(),bundle=await bundlePlanetDetailWorker(fileURLToPath(new URL('../',import.meta.url)));
const reference=JSON.parse(await readFile('.air-agents/planet-imagery-composite-cpu-20261111.json','utf8'));
const sources={};
for(const path of ['tools/planet-imagery-worker-cpu-profile.mjs','env/browser/planet-detail-compositor-port.mjs',
  'env/browser/planet-detail-compositor-worker.mjs','engine/world/imagery-composite.mjs']){
  const bytes=await readFile(new URL('../'+path,import.meta.url));sources[path]={sha256:sha(bytes),base64:bytes.toString('base64')};
}
const cases=[];
for(const c of CASES){
  const raw=[];
  for(let i=0;i<4;i++){
    const input={width:fixture.width,height:fixture.height,bounds:fixture.bounds,
      parents:fixture.parents.map(x=>({...x,data:x.data.slice()})),
      details:fixture.details.slice(0,c.detailCount).map(x=>({...x,data:x.data.slice()}))};
    let termination,terminations=0,heartbeats=0;
    const createWorker=()=>{
      const thread=new Worker(`const {parentPort}=require('node:worker_threads');globalThis.WorkerGlobalScope=Object;
        globalThis.addEventListener=(type,fn)=>parentPort.once(type,data=>fn({data}));
        globalThis.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
        import(${JSON.stringify('data:text/javascript;base64,'+Buffer.from(bundle.source).toString('base64'))}).catch(e=>{throw e;});`,{eval:true});
      const callbacks=new Map();
      return{addEventListener(type,fn){const callback=type==='message'?data=>fn({data}):error=>fn({error});callbacks.set(fn,callback);thread.on(type,callback);},
        removeEventListener(type,fn){thread.off(type,callbacks.get(fn));callbacks.delete(fn);},
        postMessage:(...args)=>thread.postMessage(...args),terminate(){terminations++;termination=thread.terminate();}};
    };
    const timer=setInterval(()=>heartbeats++,5),start=performance.now();
    let data,submitMs,wallMs;
    try{
      const pending=composeDetailInWorker(input,{createWorker});submitMs=performance.now()-start;
      data=await pending;wallMs=performance.now()-start;
    }finally{clearInterval(timer);await termination;}
    assert.equal(terminations,1);assert.ok(heartbeats>0,'Main event loop must advance');
    assert.equal(sha(data),reference.cases.find(x=>x.name===c.name).raw[0].outputSha256);
    for(const layer of [...input.parents,...input.details])assert.equal(layer.data.byteLength,0);
    raw.push({phase:i===0?'warmup':'measurement',submitMs,wallMs,heartbeats,terminations,outputSha256:sha(data)});
  }
  cases.push({...c,raw});
}
const receipt={schema:1,scope:'Actual compiled browser Worker bundle through Node worker_threads adapter; NOT browser FPS',
  protocol:{warmups:1,measurements:3,tileEdge:512,atlasEdge:1024,heartbeatIntervalMs:5,
    excludes:['fixture/snapshot creation','bitmap readback','GPU upload','browser scheduling']},
  bundle:{name:bundle.name,sha256:sha(bundle.source),base64:Buffer.from(bundle.source).toString('base64')},sources,cases};
await writeFile('.air-agents/planet-imagery-worker-cpu-20261111.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(cases.map(c=>({name:c.name,raw:c.raw.filter(x=>x.phase==='measurement')}))));
