import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {analyzeAerialVolumeSpatial as analyze} from '../tools/helpers/aerial-volume-spatial-analysis.mjs';
function fixture(width,height,offset,reasons){
  const resources={},bytes={},metadata={name:'spatial',resources,sha256:{}};
  const targetWidth=width+offset;
  for(const [name,w,h,d,format]of [['hit0',targetWidth,height,1,'rgba32float'],['hit2',targetWidth,height,1,'rgba16float'],
    ['reasons',targetWidth,height,1,'rgba16float'],['field',2,1,1,'rgba32float'],['bounds',1,1,1,'r32uint']]){
    const bpp=format==='rgba32float'?16:format==='rgba16float'?8:4,bpr=Math.ceil(w*bpp/256)*256;
    resources[name]={width:w,height:h,depth:d,format,bytesPerRow:bpr,rowsPerImage:h,byteLength:bpr*h*d};bytes[name]=Buffer.alloc(bpr*h*d);
  }
  for(const [name,size]of [['uniform',496],['water',16]]){resources[name]={byteLength:size};bytes[name]=Buffer.alloc(size);}
  bytes.uniform.writeFloatLE(width,0);bytes.uniform.writeFloatLE(height,4);bytes.uniform.writeFloatLE(offset,8);
  const words=[0,0x3c00,0x4000,0x4200,0x4400,0x4500,0x4600,0x4700,0x4800];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=y*resources.reasons.bytesPerRow+(x+offset)*8;
    bytes.reasons.writeUInt16LE(words[reasons[y*width+x]],at);bytes.reasons.writeUInt16LE(0x3c00,at+6);
  }
  const tag=()=>{for(const [name,data]of Object.entries(bytes))metadata.sha256[name]=createHash('sha256').update(data).digest('hex');};tag();
  return {metadata,bytes,tag,load:async name=>bytes[name]};
}
test('partial tiles and UBO eye offset retain exact eligible/mixed/outside counts',async()=>{
  const f=fixture(3,3,2,[0,6,8,0,0,8,8,6,0]),r=await analyze(f.metadata,f.load),t=r.tiles['2x2'];
  assert.equal(r.offset,2);assert.equal(t.totalTiles,4);assert.equal(t.eligibleTiles,3);
  assert.equal(t.fallbackTiles,2);assert.equal(t.mixedTiles,1);assert.equal(t.fallbackPixels,2);
  assert.equal(t.eligiblePixelsInsideFallbackTiles,5);assert.equal(t.reusedPixelsInsideFallbackTiles,3);
  assert.equal(t.outsidePixelsInsideFallbackTiles,1);assert.deepEqual(t.fallbackCountHistogram,{0:2,1:2});
  assert.equal(r.tiles['8x8'].totalTiles,1);assert.equal(r.tiles['8x8'].outsidePixelsInsideFallbackTiles,3);
});
test('equal pixel totals can produce different tile occupancy',async()=>{
  const a=new Array(16).fill(0),b=a.slice();a[0]=a[1]=6;b[0]=b[2]=6;
  const x=fixture(4,4,0,a),y=fixture(4,4,0,b);
  const ra=await analyze(x.metadata,x.load),rb=await analyze(y.metadata,y.load);
  assert.deepEqual(ra.reasons,rb.reasons);assert.equal(ra.tiles['2x2'].fallbackTiles,1);assert.equal(rb.tiles['2x2'].fallbackTiles,2);
  assert.equal(ra.tiles['2x2'].reusedPixelsInsideFallbackTiles,2);assert.equal(rb.tiles['2x2'].reusedPixelsInsideFallbackTiles,6);
});
test('validation rejects corrupt reasons even with fresh hashes and loads each resource once',async()=>{
  const f=fixture(1,1,1,[0]),calls={};
  await analyze(f.metadata,async name=>{calls[name]=(calls[name]??0)+1;assert.equal(calls[name],1);return f.bytes[name];});
  assert.equal(Object.keys(calls).length,7);
  f.bytes.reasons.writeUInt16LE(0x7e00,8);f.tag();await assert.rejects(analyze(f.metadata,f.load),/Invalid\/unwritten/);
});
