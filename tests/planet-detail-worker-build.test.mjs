import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';
import {bundlePlanetDetailWorker} from '../tools/planet-detail-worker-build.mjs';
import {executeDetailComposite} from '../env/browser/planet-detail-compositor-worker.mjs';

test('production worker bundle is standalone, content-addressed and executes its actual message handler',async()=>{
  const {name,source}=await bundlePlanetDetailWorker(fileURLToPath(new URL('../',import.meta.url)));
  assert.equal(name,`planet-detail-worker.${createHash('sha256').update(source).digest('hex').slice(0,10)}.js`);
  const bounds={latMin:0,latMax:1,lonMin:0,lonMax:1},data=new Uint8ClampedArray(8*8*4);
  for(let i=0;i<data.length;i+=4){data[i]=i%256;data[i+1]=81;data[i+2]=(i*7)%256;data[i+3]=255;}
  const input={width:37,height:35,bounds,parents:[{width:8,height:8,bounds,data}],details:[]};
  const expected=executeDetailComposite(input);
  const script=`const {parentPort}=require('node:worker_threads');globalThis.WorkerGlobalScope=Object;
    globalThis.addEventListener=(type,callback)=>parentPort.once(type,data=>callback({data}));
    globalThis.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
    import(${JSON.stringify('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))}).catch(e=>{throw e;});`;
  const thread=new Worker(script,{eval:true});
  try{
    const result=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Bundle execution deadline')),10000);
      thread.once('error',e=>{clearTimeout(timer);reject(e);});
      thread.once('message',m=>{clearTimeout(timer);resolve(m);});thread.postMessage({type:'compose',input});
    });
    assert.equal(result.type,'result');assert.equal(result.width,37);assert.equal(result.height,35);
    assert.deepEqual(result.data,expected);
  }finally{await thread.terminate();}
});
