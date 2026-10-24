import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFrameImage,compareFrameImages,fingerprintFrameImage} from '../rhi/frame-image-readback.mjs';

function fixture({validation=null,mapError=false}={}){
  const buffers=[],copies=[],log=[];
  const texture={width:3,height:2,format:'rgba16float',usage:1,sampleCount:1,dimension:'2d',depthOrArrayLayers:1};
  const device={pushErrorScope(){log.push('scope');},async popErrorScope(){log.push('pop');return validation;},
    createBuffer(d){const memory=new Uint8Array(d.size);for(let i=0;i<memory.length;i++)memory[i]=i%251;
      const b={...d,memory,destroyed:false,async mapAsync(){if(mapError)throw Error('map error');},getMappedRange(){return memory.buffer;},unmap(){log.push('unmap');},destroy(){this.destroyed=true;}};buffers.push(b);return b;},
    createCommandEncoder(){return {copyTextureToBuffer(a,b,size){copies.push({a,b,size});},finish(){return {};}};},
    queue:{submit(){log.push('submit');},async onSubmittedWorkDone(){log.push('fence');}}};
  return {device,texture,buffers,copies,log,input:{width:3,height:2,textures:[{key:'waterRadiance',texture}]}};
}

test('copies every row without GPU padding, unmaps/destroys owned readback and preserves texture',async()=>{
  const g=fixture(),image=await readFrameImage(g.device,g.input);
  assert.equal(g.copies[0].b.bytesPerRow,256);assert.deepEqual(g.copies[0].size,[3,2]);
  assert.deepEqual(image.images[0].data,Uint8Array.from([...g.buffers[0].memory.slice(0,24),...g.buffers[0].memory.slice(256,280)]));
  assert.equal(g.buffers[0].destroyed,true);assert.ok(g.log.indexOf('fence')<g.log.indexOf('unmap'));
  assert.equal(g.texture.destroy,undefined);
});

test('wrong texture ABI, duplicate identities and oversized snapshots reject before allocation',async()=>{
  const g=fixture();g.texture.usage=0;await assert.rejects(readFrameImage(g.device,g.input),/ABI/);
  g.texture.usage=1;g.input.textures.push({key:'other',texture:g.texture});await assert.rejects(readFrameImage(g.device,g.input),/ABI/);
  g.input.textures.pop();g.input.width=g.texture.width=10000;g.input.height=g.texture.height=10000;
  await assert.rejects(readFrameImage(g.device,g.input),/budget/);assert.equal(g.buffers.length,0);
});

for(const control of [{validation:{message:'bad copy'}},{mapError:true}])test('failed validation/map still destroys diagnostic buffers',async()=>{
  const g=fixture(control);await assert.rejects(readFrameImage(g.device,g.input));assert.ok(g.buffers.every(b=>b.destroyed));
  assert.equal(g.log.filter(x=>x==='scope').length,g.log.filter(x=>x==='pop').length);
});

test('whole image comparison catches one byte at last pixel and rejects equal nonfinite HDR',()=>{
  const make=()=>({width:3,height:2,images:[{key:'waterRadiance',format:'rgba16float',data:new Uint8Array(48)}]});
  const a=make(),b=make();assert.equal(compareFrameImages(a,b).exact,true);
  b.images[0].data[47]=1;const diff=compareFrameImages(a,b);assert.equal(diff.exact,false);assert.equal(diff.textures[0].changedBytes,1);
  assert.deepEqual(diff.textures[0].firstPixels,[[2,1]]);
  b.images[0].data[47]=0;a.images[0].data[1]=b.images[0].data[1]=0x7c;assert.equal(compareFrameImages(a,b).exact,false);
});

test('float32 radiance uses float32 finiteness, not half-word exponent masks',()=>{
  const data=new Uint8Array(16),view=new DataView(data.buffer);view.setUint32(0,0x3f807c00,true);
  const image={width:1,height:1,images:[{key:'dryRadiance',format:'rgba32float',data}]};
  assert.equal(compareFrameImages(image,image).exact,true);
  view.setFloat32(4,Infinity,true);assert.equal(compareFrameImages(image,image).exact,false);
});

test('manual fingerprints hash the exact typed view and detect a last-byte mutation',async()=>{
  const storage=Uint8Array.from({length:40},(_,i)=>i),data=storage.subarray(8,24);
  const frame={width:1,height:1,images:[{key:'dryRadiance',format:'rgba32float',data}]};
  const before=data.slice(),first=await fingerprintFrameImage(frame);
  assert.equal(first.images[0].sha256,createHash('sha256').update(data).digest('hex'));
  assert.equal(first.images[0].bytes,16);assert.deepEqual(data,before);
  assert.ok(Object.isFrozen(first)&&Object.isFrozen(first.images)&&Object.isFrozen(first.images[0]));
  data[15]^=1;assert.notEqual((await fingerprintFrameImage(frame)).images[0].sha256,first.images[0].sha256);
});

test('manual fingerprints reject malformed extents, formats and byte lengths',async()=>{
  const valid={width:1,height:1,images:[{key:'hit0',format:'rgba16float',data:new Uint8Array(8)}]};
  for(const frame of [null,{...valid,width:0},{...valid,height:NaN},{...valid,images:[]},
    {...valid,images:[{...valid.images[0],format:'rgba8unorm'}]},
    {...valid,images:[{...valid.images[0],data:new Uint8Array(7)}]}])await assert.rejects(fingerprintFrameImage(frame),/frame fingerprint/);
});
