import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetStratum} from '../engine/render/indirect-sample-budget.mjs';
import {verifyIndirectSampleReference} from '../tools/helpers/indirect-sample-reference.mjs';

function fixture(){
  const width=8,height=8,words=[0x3c00,0x4000,0x4400,0x4800];
  const image=word=>{const b=Buffer.alloc(width*height*8);for(let i=0;i<width*height;i++){
    for(let c=0;c<3;c++)b.writeUInt16LE(word,i*8+c*2);b.writeUInt16LE(0x4740,i*8+6);
  }return b;};
  const partitions=words.map(image),one=image(0),two=image(0),four=image(0x4380),tick=123;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const selected=budgetStratum([x-4,3-y],tick,0,1);
    for(let c=0;c<3;c++){const at=(y*width+x)*8+c*2;one.writeUInt16LE(words[selected],at);two.writeUInt16LE(selected%2?0x4500:0x4100,at);}
  }
  return {four,one,two,partitions,width,height,tick};
}

test('CPU-selected fixed-stratum images reproduce one/two/four normalized estimators',()=>{
  const result=verifyIndirectSampleReference(fixture());
  assert.equal(result.oneOraclePassed,true);assert.equal(result.twoOraclePassed,true);
  assert.equal(result.maxFourError,0);assert.equal(result.maxTwoError,0);
});

test('selector, two-sample darkening, stale partition, nonfinite and alpha faults reject',()=>{
  for(const mutate of [
    f=>f.one.fill(0),f=>f.two.writeUInt16LE(0x3400,0),f=>f.partitions[3].fill(0),
    f=>f.one.writeUInt16LE(0x7e00,0),f=>f.two.writeUInt16LE(0,6),
  ]){const f=fixture();mutate(f);assert.throws(()=>verifyIndirectSampleReference(f));}
});
