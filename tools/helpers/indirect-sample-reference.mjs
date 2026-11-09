import assert from 'node:assert/strict';
import {budgetStratum} from '../../engine/render/indirect-sample-budget.mjs';
import {decodeHalf} from '../dof-prefilter-gpu.mjs';

/** CPU selection of independently rendered fixed-stratum images. Sampling UV
 * is the browser mono pixel-center convention, without coverage jitter. */
export function verifyIndirectSampleReference({four,one,two,partitions,width,height,tick}){
  assert.ok(Number.isSafeInteger(width)&&width>0&&Number.isSafeInteger(height)&&height>0);
  assert.equal(partitions.length,4);
  for(const bytes of [four,one,two,...partitions])assert.equal(bytes.length,width*height*8);
  let maxFourError=0,maxTwoError=0,changed=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const pixel=[Math.floor(x+.5-width*.5),Math.floor(-(y+.5-height*.5))];
    const selected=budgetStratum(pixel,tick,0,1),opposite=(selected+2)&3;
    for(let c=0;c<4;c++){
      const at=(y*width+x)*8+c*2;
      const values=partitions.map(b=>decodeHalf(b.readUInt16LE(at)));
      const a=decodeHalf(four.readUInt16LE(at)),b=decodeHalf(two.readUInt16LE(at)),v=decodeHalf(one.readUInt16LE(at));
      for(const n of [...values,a,b,v])assert.ok(Number.isFinite(n)&&n>=0);
      if(c===3){assert.equal(a,7.25);assert.equal(b,7.25);assert.equal(v,7.25);for(const n of values)assert.equal(n,7.25);continue;}
      assert.equal(one.readUInt16LE(at),partitions[selected].readUInt16LE(at),'One-sample CPU/GPU stratum mismatch');
      const meanFour=values.reduce((sum,n)=>sum+n,0)*.25,meanTwo=(values[selected]+values[opposite])*.5;
      const fourError=Math.abs(meanFour-a),twoError=Math.abs(meanTwo-b);
      maxFourError=Math.max(maxFourError,fourError);maxTwoError=Math.max(maxTwoError,twoError);
      assert.ok(fourError<=.0015*Math.max(a,1e-4)+1e-6,'Four-stratum energy mismatch');
      assert.ok(twoError<=.0015*Math.max(b,1e-4)+1e-6,'Two-sample CPU/GPU selection or energy mismatch');
      if(one.readUInt16LE(at)!==four.readUInt16LE(at))changed++;
    }
  }
  assert.ok(changed>0,'Reduced sampling must produce nonvacuous variation');
  return {oneOraclePassed:true,twoOraclePassed:true,partitionPassed:true,maxFourError,maxTwoError,changed};
}
