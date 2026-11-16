import {readFileSync} from 'node:fs';

/** Synthetic geometry only. Reuse the actual producer metadata SHAPE, not its
 * measured preparation result or source authenticity. No field queries. */
export function terrainMeshFixture({refinedIndex=-1,bowIndex=-1,rotatedIndex=-1}={}){
  const original=JSON.parse(readFileSync(new URL('../../docs/evidence/pooled-terrain-preparation-20261116.json',import.meta.url)));
  const report={...structuredClone(original),viewKey:'synthetic-terrain-view',rows:[],totalSampleCalls:0,
    outputTriangles:0,preparedTiles:16,missing:[],completedHoldoutSamples:0,
    archiveSHA256:'a'.repeat(64),packetSHA256:'b'.repeat(64),preparationFrameSHA256:'c'.repeat(64)};
  const shape=original.rows[0].tile.metadata,tiles=[];
  for(let index=0;index<16;index++){
    const row=Math.floor(index/4),column=index%4,n=index===refinedIndex||index===bowIndex?2:1;
    const positions=[],normals=[],uv=[],indices=[];
    for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){
      const u=x/n,v=y/n,h=index===bowIndex&&x===0&&y===1?.25:0;
      positions.push(...(index===rotatedIndex?[v,h,-u]:[u,h,v]));normals.push(0,1,0);uv.push(u,v);
    }
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const a=y*(n+1)+x,b=a+1,c=a+n+1,d=c+1;indices.push(a,c,b,b,c,d);
    }
    const count=indices.length/3,metadata={...structuredClone(shape),vertexCount:positions.length/3,triangleCount:count};
    const frame={anchor:[column,0,row],axes:index===rotatedIndex?[[0,0,1],[0,1,0],[-1,0,0]]:[[1,0,0],[0,1,0],[0,0,1]]};
    const tile={mesh:{positions:Float64Array.from(positions),normals:Float32Array.from(normals),uvs:Float32Array.from(uv),
      indices:Uint32Array.from(indices)},parameterCoordinates:Float64Array.from(uv),triangleErrorLimits:new Float64Array(count).fill(.05),frame,metadata};
    const validation={samples:count*3,aboveTarget:0,maxResidualMeters:0};
    report.rows.push({index,row,column,latitude:[3-row,4-row],longitude:[column,column+1],successful:true,
      sampleCalls:0,sampleCallAllowance:Math.floor(250000/(16-index)),sourceCallsRemainingBefore:250000,
      triangleAllowanceCharged:2048,outputTriangles:count,validation:structuredClone(validation),tile:{metadata:structuredClone(metadata),frame:structuredClone(frame)}});
    report.outputTriangles+=count;report.completedHoldoutSamples+=count*3;
    tiles.push({index,row,column,tile,validation,errorPolicyKey:report.viewKey});
  }
  return {tiles,report};
}
