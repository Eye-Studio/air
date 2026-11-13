import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('explicit upscale preparation waits for compilation and refuses unavailable presentation',async()=>{
 const source=readFileSync(new URL('../rhi/webgpu-pipelines.js',import.meta.url),'utf8');
 const start=source.indexOf('      async prepareUpscalePipeline()'),end=source.indexOf('      stopUpscaleCompilation()',start);
 const method=source.slice(start,end).trim().replace(/,$/,'');
 let finish,requested=0,checked=0,settled=false;
 const promise=new Promise(resolve=>{finish=resolve;});
 const make=new Function('upscalePromise','upscalePipeline','upscaleStopped','requestUpscalePipeline','assertOpen',`return {${method}};`);
 const owner=make(promise,{},false,()=>requested++,()=>checked++);
 const ready=owner.prepareUpscalePipeline().then(value=>{settled=true;return value;});
 await Promise.resolve();assert.equal(settled,false);assert.equal(requested,1);finish();
 assert.equal(await ready,true);assert.equal(checked,1);
 assert.equal(await make(Promise.resolve(),null,false,()=>{},()=>{}).prepareUpscalePipeline(),false);
 assert.equal(await make(Promise.resolve(),{},true,()=>{},()=>{}).prepareUpscalePipeline(),false);
 await assert.rejects(make(Promise.resolve(),{},false,()=>{},()=>{throw Error('disposed');}).prepareUpscalePipeline(),/disposed/);
});

test('RHI explicit presentation preparation cannot run during a frame or after disposal',async()=>{
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 const start=source.indexOf('      prepareUpscalePresentation()'),end=source.indexOf('      uploadPrimaryMesh(',start);
 const method=source.slice(start,end).trim().replace(/,$/,'');
 const make=new Function('disposed','encoder','postPipelines',`return {${method}};`);
 let called=0;const post={prepareUpscalePipeline:async()=>{called++;return true;}};
 assert.equal(await make(false,null,post).prepareUpscalePresentation(),true);assert.equal(called,1);
 for(const [disposed,encoder]of [[true,null],[false,{}]])assert.throws(()=>make(disposed,encoder,post).prepareUpscalePresentation(),/outside an active frame/);
 assert.equal(called,1);
});
