import test from 'node:test';
import assert from 'node:assert/strict';
import {createOutputHdrCapture} from '../tools/helpers/output-hdr-capture.mjs';

globalThis.GPUBufferUsage={COPY_DST:1,MAP_READ:2};globalThis.GPUMapMode={READ:1};
function setup({saveError=false,mapError=false,descriptor={},width=512,height=320}={}){
  let size=0;const saved=new Map(),events=[],view={},texture={format:'rgba16float',width,height,depthOrArrayLayers:1,createView(){return view;}};
  const helper=createOutputHdrCapture({save:async(n,b)=>{if(saveError)throw Error('save');saved.set(n,b);}});
  helper.texture(texture);const v=texture.createView(descriptor),group={};
  helper.group(group,{entries:[{binding:5,resource:v}]});
  const pass={setBindGroup(){},end(){}},encoder={beginComputePass(){return pass;},copyTextureToBuffer(){events.push('copy');},finish(){return{};}};
  const buffer={mapState:'unmapped',async mapAsync(){if(mapError)throw Error('map');this.mapState='mapped';},
    getMappedRange(){return new ArrayBuffer(size);},unmap(){events.push('unmap');this.mapState='unmapped';},destroy(){events.push('destroy');}};
  const device={createBuffer(descriptor){size=descriptor.size;return buffer;},createCommandEncoder(){return encoder;},queue:{submit(){events.push('submit');}}};
  function frame(label='pro-output'){
    helper.beginFrame();const p=helper.interceptEncoder(encoder).beginComputePass({label});p.setBindGroup(1,group);p.end();
  }
  return{helper,device,events,saved,frame};
}
test('actual output binding is copied once after frame and stale frame targets are rejected',async()=>{
  const f=setup();await assert.rejects(f.helper.capture(f.device,'missing'));
  f.frame();const result=await f.helper.capture(f.device,'frame');
  assert.equal(result.bytes,4096*320);assert.equal(f.saved.get('frame.hdr.bin').length,result.bytes);
  assert.deepEqual(f.events,['copy','submit','unmap','destroy']);
  f.helper.beginFrame();await assert.rejects(f.helper.capture(f.device,'stale'));
  f.frame('unrelated');await assert.rejects(f.helper.capture(f.device,'other'));
});
test('save and map failures still destroy temporary readback and allow a new capture',async()=>{
  for(const option of ['saveError','mapError']){
    const f=setup({[option]:true});f.frame();await assert.rejects(f.helper.capture(f.device,'failed'));
    assert.equal(f.events.at(-1),'destroy');
    f.helper.beginFrame();
  }
});
test('non-base subresources are rejected rather than read as base texture',async()=>{
  for(const descriptor of [{baseMipLevel:1},{baseArrayLayer:1},{arrayLayerCount:2},{dimension:'2d-array'}]){
    const f=setup({descriptor});f.frame();await assert.rejects(f.helper.capture(f.device,'wrong'));assert.deepEqual(f.events,[]);
  }
});
test('observed odd-sized target uses aligned HDR rows and bounded allocation',async()=>{
  const f=setup({width:788,height:559});f.frame();const result=await f.helper.capture(f.device,'observed');
  assert.equal(result.width,788);assert.equal(result.height,559);assert.equal(result.bytesPerRow,6400);
  assert.equal(result.bytes,6400*559);
  const invalid=setup({width:4097,height:1});invalid.frame();await assert.rejects(invalid.helper.capture(invalid.device,'oversize'));
  assert.deepEqual(invalid.events,[]);
});
