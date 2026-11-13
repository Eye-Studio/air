import test from 'node:test';
import assert from 'node:assert/strict';
import {createAerialVolumeLayout,aerialVolumeDepth} from '../engine/render/aerial-volume-layout.mjs';
import {buildDemand} from '../tools/helpers/aerial-volume-demand-reference.mjs';
const make=(width,height,tilePixels=2)=>createAerialVolumeLayout({width,height,tilePixels,depthSegments:8,
  farDistance:1024,depthScale:1,maxTextureDimension3D:2048,maxBytes:64*1024**2});
function verify(layout,depths,result){
  const {width,height,columns,rows,depthSegments}=layout;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const d=depths[y*width+x];if(!Number.isFinite(d)||d<=0||d>layout.farDistance)continue;
    const nx=width===1?0:x*(columns-1)/(width-1),ny=height===1?0:y*(rows-1)/(height-1);
    const z=d===layout.farDistance?depthSegments:Math.log1p(d/layout.depthScale)/layout.logRange*depthSegments;
    for(let corner=0;corner<8;corner++){
      const cx=Math.min(columns-1,Math.floor(nx)+(corner&1));
      const cy=Math.min(rows-1,Math.floor(ny)+((corner>>1)&1));
      const cz=Math.min(depthSegments,Math.floor(Math.max(0,Math.min(depthSegments,z)))+((corner>>2)&1));
      assert.ok(result[cy*columns+cx]>=cz,`omitted ${cx},${cy},${cz}`);
    }
  }
}
test('odd, single and partial views cover every independently enumerated corner',()=>{
  for(let w=1;w<=11;w++)for(let h=1;h<=9;h++)for(const tile of [1,2,4,16]){
    const l=make(w,h,tile),values=[0,-1,NaN,Infinity,2048,1,1024];
    for(let i=0;i<=8;i++){values.push(Math.fround(aerialVolumeDepth(l,i)));if(i<8)values.push(Math.fround(aerialVolumeDepth(l,i+.5)));}
    for(let shift=0;shift<3;shift++){
      const depths=Float32Array.from({length:w*h},(_,i)=>values[(i+shift*7)%values.length]);
      const r=buildDemand(l,depths);assert.ok(r instanceof Int32Array);assert.equal(r.length,l.columns*l.rows);
      verify(l,depths,r);assert.ok(r.every(n=>n>=-1&&n<=8));
    }
  }
});
test('sky leader cannot hide neighboring surface and far endpoint demands full prefix',()=>{
  const l=make(5,3),depths=new Float32Array(15);depths[1]=1024;
  const r=buildDemand(l,depths);verify(l,depths,r);assert.equal(r[0],8);assert.equal(r[1],8);
  assert.equal(r.at(-1),-1);depths.fill(0);assert.equal(r[0],8);
  assert.ok(buildDemand(l,depths).every(n=>n===-1));
});

test('qualification-size views retain every depth bracket over the complete pixel grid',()=>{
  for(const [width,height] of [[512,320],[513,321],[575,319]]){
    const l=make(width,height,16);
    const depths=Float32Array.from({length:width*height},(_,i)=>
      i%13===0?0:Math.fround(aerialVolumeDepth(l,(i%257)/256*l.depthSegments)));
    verify(l,depths,buildDemand(l,depths));
  }
});
test('missing/rejected endpoints contribute no demand; invalid layouts and shared input reject',()=>{
  const l=make(3,2),depths=new Float32Array([0,-1,NaN,Infinity,-Infinity,2048]);
  assert.ok(buildDemand(l,depths).every(n=>n===-1));
  assert.throws(()=>buildDemand(l,new Float32Array(5)));
  assert.throws(()=>buildDemand(Object.freeze({...l,slices:1}),depths));
  assert.throws(()=>buildDemand({...l},depths));
  if(typeof SharedArrayBuffer!=='undefined')assert.throws(()=>buildDemand(l,new Float32Array(new SharedArrayBuffer(24))));
});
