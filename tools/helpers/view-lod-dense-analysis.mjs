import assert from 'node:assert/strict';
import {bruteStaticMesh} from '../static-mesh-query-gpu.mjs';
export function analyzeViewLodDense(f,bytes,raster,priorRoots){
  assert.equal(bytes.length,(f.count+3)*32);const {width,height}=f.metadata.view;
  assert.equal(raster.length,width*height*16);const counts={canonicalHits:0,rangeOrShellMisses:0,exhausted:0,rasterHits:0,common:0,
    rasterWithCanonicalMiss:0,rasterWithExhaustion:0,canonicalWithoutRaster:0};
  const depths=[],angles=[];let maxRootResidual=0,maxNormalLengthError=0,worstDepthPixel=null,worstDepth=0;
  for(let i=0;i<f.count;i++){
    const at=i*32,t=bytes.readFloatLE(at),field=bytes.readFloatLE(at+4),status=bytes.readFloatLE(at+8),r=raster.readFloatLE(i*16+12);
    assert.ok([t,field,status,r].every(Number.isFinite));assert.equal(bytes.readFloatLE(at+12),1);assert.equal(bytes.readFloatLE(at+28),1);
    assert.ok(status===0||status===1||status===2);
    if(status===1){assert.ok(t>=.001&&t<=4000);counts.canonicalHits++;maxRootResidual=Math.max(maxRootResidual,Math.abs(field));
      const n=[0,1,2].map(k=>bytes.readFloatLE(at+16+k*4));assert.ok(n.every(Number.isFinite));
      maxNormalLengthError=Math.max(maxNormalLengthError,Math.abs(Math.hypot(...n)-1));
    }else if(status===2){assert.equal(t,-2);counts.exhausted++;}else{assert.equal(t,-1);counts.rangeOrShellMisses++;}
    if(r>0){counts.rasterHits++;if(status===2)counts.rasterWithExhaustion++;else if(status===0)counts.rasterWithCanonicalMiss++;
      else{counts.common++;const depth=Math.abs(t-r);depths.push(depth);
        if(depth>worstDepth){worstDepth=depth;worstDepthPixel={index:i,x:i%width,y:Math.floor(i/width),canonicalT:t,rasterT:r,rootField:field};}
        const n=[0,1,2].map(k=>bytes.readFloatLE(at+16+k*4)),m=[0,1,2].map(k=>raster.readFloatLE(i*16+k*4));
        const dot=n.reduce((s,v,k)=>s+v*m[k],0)/(Math.hypot(...n)*Math.hypot(...m));
        assert.ok(Number.isFinite(dot));angles.push(Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI);
      }}else if(status===1)counts.canonicalWithoutRaster++;
  }
  for(let p=f.count*32;p<bytes.length;p+=4)assert.equal(bytes.readUInt32LE(p),0xdeadbeef);
  const summary=a=>{a.sort((x,y)=>x-y);return {count:a.length,median:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1)};};
  let maxCohortDepthDifference=0,cohortStatusMismatches=0;
  for(let y=0;y<11;y++)for(let x=0;x<17;x++){
    const row=y*17+x,px=Math.floor((x+.5)*width/17),py=Math.floor((y+.5)*height/11),at=(py*width+px)*32;
    const old=priorRoots.readFloatLE(row*16),now=bytes.readFloatLE(at);
    if((old>0)!==(now>0))cohortStatusMismatches++;
    if(old>0&&now>0)maxCohortDepthDifference=Math.max(maxCohortDepthDifference,Math.abs(old-now));
  }
  const normals=summary(angles),depth=summary(depths);
  if(worstDepthPixel){
    const i=worstDepthPixel.index,ray=f.input.subarray(i*8,i*8+8),local=Float32Array.from(ray);
    for(let k=0;k<3;k++)local[k]-=f.tile.frame.anchor[k];
    const hit=bruteStaticMesh(f.mesh.packet,local);assert.ok(hit?.t>0);
    const normal=[0,1,2].map(k=>bytes.readFloatLE(i*32+16+k*4));
    Object.assign(worstDepthPixel,{bruteTriangleT:hit.t,rasterVsBrute:Math.abs(hit.t-worstDepthPixel.rasterT),
      canonicalNormalRayCosine:Math.abs(normal.reduce((s,v,k)=>s+v*ray[4+k],0))});
  }
  return {counts,depthMeters:depth,normalDegrees:normals,maxRootResidual,maxNormalLengthError,maxCohortDepthDifference,cohortStatusMismatches,worstDepthPixel,
    gates:{normalP95Degrees:5,normalMaxDegrees:15,cohortDepthMeters:.0001,
      normalPassed:normals.p95<=5&&normals.max<=15,coveragePassed:counts.rasterWithCanonicalMiss===0&&counts.rasterWithExhaustion===0,
      cohortPassed:cohortStatusMismatches===0&&maxCohortDepthDifference<=.0001},
    ordinaryAccepted:false,scope:'Dense bounded canonical terrain normal/depth versus finite raster tile, not final lit image, full-world, physics or FPS acceptance.'};
}
