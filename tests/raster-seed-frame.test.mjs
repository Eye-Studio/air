import test from 'node:test';
import assert from 'node:assert/strict';
import {captureRasterSeedFrame,RASTER_SEED_META_BYTES,RASTER_SEED_FRAME_FIELDS} from '../engine/render/raster-seed-frame.mjs';
function input(){const u=new Float32Array(124);u.set([4,2,0,0]);u[7]=70;u[57]=-6371000;u[89]=6371000;
  u.set([0,0,1],72);u.set([1,0,0],76);u.set([0,1,0],80);
  return {uniforms:u,targetWidth:4,targetHeight:2,viewport:{x:0,y:0,width:4,height:2},sourceGeneration:1,targetGeneration:2,viewSlot:0};}
test('seed frame owns exact metadata and rejects stale view/source/target state',()=>{
  const a=input(),c=captureRasterSeedFrame(a);assert.equal(c.metadata().byteLength,224);assert.equal(RASTER_SEED_META_BYTES,224);assert.equal(c.matches(input()),true);
  const copy=c.metadata();copy.fill(0);assert.equal(c.matches(input()),true);
  for(const override of [{sourceGeneration:2},{targetGeneration:3},{viewSlot:1},{enabled:false},{targetWidth:5}])
    assert.equal(c.matches({...input(),...override}),false);
  for(const[,at]of RASTER_SEED_FRAME_FIELDS){const b=input();b.uniforms[at]+=1;assert.equal(c.matches(b),false);}
  for(const at of [107,119]){const b=input();b.uniforms[at]=1;assert.equal(c.matches(b),false);}
  a.uniforms[4]=100;assert.equal(c.matches(a),false);assert.equal(c.matches(input()),true);
});
test('invalid aperture, target/viewport, epoch, basis and shared frame cannot be captured',()=>{
  for(const override of [{sourceGeneration:0},{targetGeneration:2**32},{viewSlot:8},{targetWidth:3},
    {viewport:{x:0,y:1,width:4,height:1}},{uniforms:new Float32Array(new SharedArrayBuffer(496))}])
    assert.throws(()=>captureRasterSeedFrame({...input(),...override}));
  for(const[at,value]of [[10,.001],[7,180],[89,0],[74,0],[4,NaN]]){
    const b=input();b.uniforms[at]=value;assert.throws(()=>captureRasterSeedFrame(b));
  }
});
