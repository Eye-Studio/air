import test from 'node:test';
import assert from 'node:assert/strict';
import {composePlanetDetail} from '../env/browser/planet-detail-imagery.mjs';
import {executeDetailComposite} from '../env/browser/planet-detail-compositor-worker.mjs';

test('browser host transfers fresh snapshots, publishes identical pixels and never closes residents',async t=>{
  const saved=new Map(),install=(key,value)=>{
    saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  };
  t.after(()=>{for(const [key,value]of saved)value?Object.defineProperty(globalThis,key,value):delete globalThis[key];});
  let terminated=0,created=0,bitmaps=0;const transferred=[];
  class TestWorker{
    listeners=new Map();
    constructor(url,options){created++;assert.equal(options.type,'module');assert.match(String(url),/planet-detail-compositor-worker\.mjs$/);}
    addEventListener(type,listener){this.listeners.set(type,listener);}
    removeEventListener(type){this.listeners.delete(type);}
    terminate(){terminated++;}
    postMessage(message,transfer){
      transferred.push(...transfer);
      const copy=structuredClone(message,{transfer});
      queueMicrotask(()=>this.listeners.get('message')?.({data:{type:'result',width:copy.input.width,
        height:copy.input.height,data:executeDetailComposite(copy.input)}}));
    }
  }
  install('Worker',TestWorker);
  install('OffscreenCanvas',class{
    getContext(){return{drawImage(image){this.image=image;},getImageData(){return{data:new Uint8ClampedArray(this.image.data)};}};}
  });
  install('ImageData',class{constructor(data,width,height){Object.assign(this,{data,width,height});}});
  install('createImageBitmap',async image=>{bitmaps++;return image;});
  install('EngineBootProgress',{yieldTask(){throw Error('Worker must not compose rows on main thread');}});
  const bounds={latMin:40,latMax:41,lonMin:70,lonMax:71};
  const pixels=new Uint8ClampedArray(512*512*4);
  for(let i=0;i<pixels.length;i+=4){pixels[i]=(i>>2)%256;pixels[i+1]=(i>>10)%256;pixels[i+2]=71;pixels[i+3]=255;}
  const before=pixels.slice(),parent={width:512,height:512,data:pixels,close(){assert.fail('Resident bitmap must remain owned by cache');}};
  const plan={width:37,height:35,bounds,parentPlan:{tiles:[{tile:{bounds}}]}};
  const expected=executeDetailComposite({width:37,height:35,bounds,parents:[{width:512,height:512,bounds,data:pixels}],details:[]});
  const result=await composePlanetDetail(plan,[parent],[],new AbortController().signal);
  assert.deepEqual(result.data,expected);assert.deepEqual(pixels,before);
  assert.equal(created,1);assert.equal(terminated,1);assert.equal(bitmaps,1);
  assert.equal(transferred.length,1);assert.equal(transferred[0].byteLength,0);
});
