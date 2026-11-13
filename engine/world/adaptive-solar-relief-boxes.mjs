const pair=a=>Array.isArray(a)&&a.length===2&&Array.from(a).every(Number.isFinite)&&a[0]<=a[1];

/** CPU reference refinement. Keeps all rejected/budget-limited cells as coarse
 * enclosures; never deletes a possibly relevant terrain region. */
export function buildAdaptiveSolarReliefBoxes(producer,{latitude,longitude,receiverBounds,maxDepth=16,maxCells=4096,minSpanDegrees=.0001}={}){
  if(typeof producer?.build!=='function'||!pair(latitude)||!pair(longitude)
    ||!Array.isArray(receiverBounds)||receiverBounds.length!==3||!Array.from(receiverBounds).every(pair)
    ||!Number.isSafeInteger(maxDepth)||maxDepth<0||maxDepth>20
    ||!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>4096||!Number.isFinite(minSpanDegrees)||minSpanDegrees<=0)
    throw RangeError('Bounded adaptive solar domain required');
  const queue=[{latitude:latitude.slice(),longitude:longitude.slice(),depth:0}],boxes=[];let nodesVisited=0,refined=0;
  while(queue.length){
    const cell=queue.shift(),result=producer.build({...cell,rows:1,columns:1}),box=result.boxes[0];
    if(!box?.projectionAxes)throw TypeError('Solar-projected geographic producer required');
    nodesVisited+=result.nodesVisited;
    const overlaps=box.min[0]<=receiverBounds[0][1]&&box.max[0]>=receiverBounds[0][0]
      &&box.min[1]<=receiverBounds[1][1]&&box.max[1]>=receiverBounds[1][0]&&box.max[2]>=receiverBounds[2][0];
    const lat=cell.latitude,lon=cell.longitude;
    if(overlaps&&cell.depth<maxDepth&&Math.max(lat[1]-lat[0],lon[1]-lon[0])>minSpanDegrees
      &&queue.length+boxes.length+4<=maxCells){
      const midLat=(lat[0]+lat[1])/2,midLon=(lon[0]+lon[1])/2;
      for(const a of [[lat[0],midLat],[midLat,lat[1]]])for(const b of [[lon[0],midLon],[midLon,lon[1]]])
        queue.push({latitude:a,longitude:b,depth:cell.depth+1});
      refined++;
    }else boxes.push(box);
  }
  return Object.freeze({boxes:Object.freeze(boxes),nodesVisited,refined,sourceCoverageCertified:false,gpuCertified:false,
    scope:'CPU reference adaptive cell enclosures; unchanged coarse cells on budget exhaustion. No rounded GPU or full-world coverage proof.'});
}
