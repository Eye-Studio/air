import assert from 'node:assert/strict';
import {decodeHalf} from '../dof-prefilter-gpu.mjs';

/** Actual reconstruction kernel controls, independent of scene ray traversal. */
export async function runIndirectReconstructionControls({device,pipeline,own,save}){
  const width=8,height=8,pixels=64;
  const buffer=(size,usage)=>own(device.createBuffer({size,usage}));
  const make=format=>own(device.createTexture({size:[width,height],format,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC}));
  const textures=[make('rgba32float'),...Array.from({length:5},()=>make('rgba16float'))];
  const frame=new Float32Array(128);frame.set([width,height]);frame[7]=60;frame.set([0,0,1],72);frame.set([1,0,0],76);frame.set([0,1,0],80);frame[119]=-1;
  const uniform=buffer(512,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);device.queue.writeBuffer(uniform,0,frame);
  const coverage=buffer(pixels*4,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
  const read=buffer(256*height,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),coverRead=buffer(pixels*4,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const groups=[device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniform}}]}),
    device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[...textures.map((t,binding)=>({binding,resource:t.createView()})),{binding:6,resource:{buffer:coverage}}]})];
  await save('control-frame.bin',frame);
  const reports=[];
  for(const mode of ['plane','thin-depth','poison','distance-limit']){
    const h0=new Float32Array(pixels*4),h1=new Uint16Array(pixels*4),h2=new Uint16Array(pixels*4),sparse=new Uint16Array(pixels*4).fill(0x7e00),base=new Uint16Array(pixels*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=y*width+x,at=i*4,changed=(x&1)!==0||(y&1)!==0,thin=mode==='thin-depth'&&x===3;
      const uv=[(x+.5-4)/8,-(y+.5-4)/8],scale=Math.tan(Math.PI/6),length=Math.hypot(uv[0]*scale,uv[1]*scale,1);
      h0.set([0,0,-1,(mode==='distance-limit'?100:thin?3:5)*length],at);
      h1.set(changed?[0x3800,0x3400,0x3c00,0]:[0x3400,0x3800,0x3a00,0],at);
      h2.set([0x3c00,0,0,0xbc00],at);base.set([0x3000,0x3400,0x3800,0x4740],at);
      if((x&1)===0&&(y&1)===0&&mode!=='poison')sparse.set([0x3800,0x3c00,0x3e00,0x4740],at);
    }
    for(const [index,data]of [[0,h0],[1,h1],[2,h2],[3,sparse],[4,base]]){
      await save(`control-${mode}-input-${index}.bin`,data);
      device.queue.writeTexture({texture:textures[index]},data,{bytesPerRow:width*(index===0?16:8)},[width,height]);
    }
    const poison=new Uint16Array(pixels*4).fill(0x7e00);device.queue.writeTexture({texture:textures[5]},poison,{bytesPerRow:64},[width,height]);
    device.queue.writeBuffer(coverage,0,new Uint32Array(pixels).fill(0xffffffff));
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(1,1);pass.end();
    encoder.copyTextureToBuffer({texture:textures[5]},{buffer:read,bytesPerRow:256},[width,height]);encoder.copyBufferToBuffer(coverage,0,coverRead,0,pixels*4);
    device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
    await read.mapAsync(GPUMapMode.READ);let padded;try{padded=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
    const bytes=Buffer.alloc(pixels*8);for(let y=0;y<height;y++)padded.copy(bytes,y*64,y*256,y*256+64);
    await coverRead.mapAsync(GPUMapMode.READ);let codes;try{codes=Buffer.from(coverRead.getMappedRange().slice(0));}finally{coverRead.unmap();}
    let holes=0,maxError=0;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=y*width+x,missing=mode==='poison'||(mode==='thin-depth'&&x===3),bypass=mode==='distance-limit',code=codes.readUInt32LE(i*4);
      assert.equal(code,bypass?3:missing?0:(x%2===0&&y%2===0?1:2));if(missing)holes++;
      for(let c=0;c<4;c++){
        const actual=decodeHalf(bytes.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(actual));
        const baseValue=decodeHalf(base[i*4+c]),expected=c===3||missing||bypass?baseValue:baseValue+2*decodeHalf(h1[i*4+c]);
        maxError=Math.max(maxError,Math.abs(actual-expected));assert.ok(Math.abs(actual-expected)<=.002,'Reconstruction plane energy or depth leak');
      }
    }
    await save(`control-${mode}-output.bin`,bytes);await save(`control-${mode}-coverage.bin`,codes);reports.push({mode,holes,maxError});
  }
  return reports;
}
