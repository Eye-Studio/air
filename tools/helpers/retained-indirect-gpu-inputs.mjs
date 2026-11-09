import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readIndirectPrimaryEvidence} from './indirect-primary-evidence-reader.mjs';
import {packControlledSceneGeometry} from './controlled-scene-buffers.mjs';

/** Resource construction only; caller owns device, submission and destruction. */
export async function createRetainedIndirectGpuInputs({device,program,frame,primaryFrame,sourceScene,own,save,copies=1}){
  const retained=readIndirectPrimaryEvidence(),width=frame[0],height=frame[1];
  assert.equal(width,512);assert.equal(height,320);
  assert.ok(copies===1||copies===2);
  const bytes=value=>Buffer.from(value.buffer,value.byteOffset,value.byteLength),sha=value=>createHash('sha256').update(value).digest('hex');
  assert.equal(sha(bytes(primaryFrame)),sha(retained.read('frame.bin')),'Retained camera/reference frame drift');
  assert.equal(frame.length,primaryFrame.length);
  for(let i=0;i<frame.length;i++)if(i<40||i>43)assert.equal(frame[i],primaryFrame[i],'Only Sun lighting may differ from retained primary inputs: word '+i);
  assert.deepEqual(sourceScene.metadata.origin,JSON.parse(retained.read('fixture.json')).origin,'Retained F64 origin drift');
  assert.equal(program.trace.replaceAll('\r\n','\n'),retained.read('primary-trace.wgsl').toString().replaceAll('\r\n','\n'),'Retained primary shader drift');
  assert.deepEqual(JSON.parse(JSON.stringify(program.contracts)),JSON.parse(retained.read('contracts.json')));
  const packed=packControlledSceneGeometry(sourceScene.geometry);
  for(const [binding,data] of [[1,packed.spheres],[6,packed.boxes],[16,sourceScene.terrain],[18,sourceScene.relief]])
    assert.equal(sha(bytes(data)),sha(retained.read('scene-'+binding+'.bin')),'Retained scene binding '+binding+' drift');
  const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
    if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
  const scene=new Map([[0,buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)]]);
  for(const binding of [1,6,7,12,16,17,18]){const data=retained.read('scene-'+binding+'.bin');
    scene.set(binding,buffer(data,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST));await save('scene-'+binding+'.bin',data);}
  const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
  const texel=retained.read('material-placeholder.bin');device.queue.writeTexture({texture:dummy},texel,{bytesPerRow:4},[1,1]);await save('material.bin',texel);
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),sceneEntries=program.contracts.sceneLayout.map(e=>({binding:e.binding,
    resource:e.buffer?{buffer:scene.get(e.binding)}:e.binding===2?sampler:dummy.createView()}));
  const geometry={terrain:{buffer:scene.get(16),epoch:Object.freeze({})},relief:{buffer:scene.get(18),epoch:Object.freeze({})}},targets=new Map();
  for(const binding of program.contracts.bindings.indirect){
    const texture=own(device.createTexture({size:[width*copies,height],format:binding===0?'rgba32float':'rgba16float',
      usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));targets.set(binding,texture);
    if(binding!==9){const data=retained.read(binding===8?'base.bin':'target-'+binding+'.bin');await save('input-'+binding+'.bin',data);
      for(let copy=0;copy<copies;copy++)device.queue.writeTexture({texture,origin:[copy*width,0,0]},data,{bytesPerRow:width*(binding===0?16:8)},[width,height]);}
  }
  const views=Object.fromEntries(Object.entries({0:'gbufHit0View',1:'gbufHit1View',2:'gbufHit2View',3:'gbufHit3View',8:'fxScratchView',9:'fxTempView'})
    .map(([b,k])=>[k,targets.get(Number(b)).createView()]));
  return{buffer,sceneEntries,geometry,targets,views,material:retained.read('target-2.bin')};
}
