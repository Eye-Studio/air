import assert from 'node:assert/strict';

/** Compare real primary MRTs, not a final lit image or a timing certificate. */
export function checkRasterSeedTerrain({width,height,references,input},baseline,fallback,covered){
  const stride=Math.ceil(width*16/256)*256,planeBytes=stride*height;
  assert.equal(baseline.length,planeBytes*4);assert.equal(fallback.length,baseline.length);assert.equal(covered.length,baseline.length);
  assert.ok(baseline.equals(fallback));
  let changedPixels=0,unchangedPixels=0,maxDepthDifference=0;const angles=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=y*stride+x*16,a=Array.from({length:4},(_,k)=>baseline.readFloatLE(at+k*4));
    const b=Array.from({length:4},(_,k)=>covered.readFloatLE(at+k*4));
    assert.ok(a.every(Number.isFinite)&&b.every(Number.isFinite));
    const changed=!baseline.subarray(at,at+16).equals(covered.subarray(at,at+16));
    if(!changed){unchangedPixels++;
      for(let plane=1;plane<4;plane++){
        const p=plane*planeBytes+y*stride+x*8;
        assert.ok(baseline.subarray(p,p+8).equals(covered.subarray(p,p+8)),'Uncovered material changed');
      }
      continue;
    }
    changedPixels++;assert.ok(a[3]>0&&b[3]>0,'Seeded terrain must retain a positive canonical hit');
    maxDepthDifference=Math.max(maxDepthDifference,Math.abs(a[3]-b[3]));
    const al=Math.hypot(...a.slice(0,3)),bl=Math.hypot(...b.slice(0,3));assert.ok(al>.99&&bl>.99);
    angles.push(Math.acos(Math.max(-1,Math.min(1,a.slice(0,3).reduce((s,v,k)=>s+v*b[k],0)/(al*bl))))*180/Math.PI);
  }
  angles.sort((a,b)=>a-b);assert.ok(changedPixels>0);
  let referenceHits=0,maxReferenceDepthError=0;
  for(let i=0;i<references.length;i++)if(references[i].t>0){
    const r=references[i],t=covered.readFloatLE(Math.floor(r.py)*stride+Math.floor(r.px)*16+12);
    referenceHits++;maxReferenceDepthError=Math.max(maxReferenceDepthError,Math.abs(t-input[i*12+8]));
  }
  assert.ok(referenceHits>0&&maxReferenceDepthError<.002,'Actual terrain placement exceeded the existing 2mm raster gate');
  const normalP95Degrees=angles[Math.floor((angles.length-1)*.95)],normalMaxDegrees=angles.at(-1);
  assert.ok(normalP95Degrees<5&&normalMaxDegrees<15,'Existing normal gate failed');
  return {changedPixels,unchangedPixels,maxDepthDifference,normalP95Degrees,normalMaxDegrees,
    referenceHits,maxReferenceDepthError,uncoveredAllMrtExact:true,canonicalFallbackExact:true,ordinaryAccepted:false};
}
