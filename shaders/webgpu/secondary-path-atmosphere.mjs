const marker='// secondaryPathAtmosphere:v1\n';

/** Pair with origin-aware secondary sky, after continuation assembly. */
export function useSecondaryPathAtmosphere(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function'||source.includes(marker))
    throw TypeError('Fresh secondary path source required');
  const storedParent='glassStageRecords[recordIndex].parents[legIndex]';
  const storedLeg='glassStageRecords[recordIndex].base.legs[legIndex]';
  const calls=['addPathAtmosphere(col, rd, dist)','addPathAtmosphere(color, leg.rd, parent.pathDist)',
    `addPathAtmosphere(color, ${storedLeg}.rd, ${storedParent}.pathDist)`];
  if(!calls.some(call=>source.includes(call)))return source;
  if(source.includes('apertureStateCameraPos('))throw Error('Correct secondary finite air before optical camera adaptation');
  if(/getSkyColor\((?:rd|leaf\.rd)\)/.test(source))throw Error('Correct secondary sky origins first');
  const get=name=>{
    const range=functionRange(source,name);
    if(!range||source.slice(range.start,range.end)!==range.text)throw Error('Path function range changed: '+name);
    return range;
  };
  const original=get('addPathAtmosphere').text;
  const signature='fn addPathAtmosphere(sceneCol: vec3f, rd: vec3f, pathDist: f32)';
  if(!original.startsWith(signature)||original.split('integrateAtmosphere(rd, pathDist)').length!==2)
    throw Error('Canonical path atmosphere policy changed');
  let helper=original.replace(signature,'fn addSecondaryPathAtmosphereAt(sceneCol: vec3f, origin: vec3f, rd: vec3f, pathDist: f32)')
    .replace('integrateAtmosphere(rd, pathDist)','integrateAtmosphereSegmentAt(origin, rd, pathDist, true)');
  const core=get('integrateAtmosphereSegment').text.replace('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool)',
    'fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)').replaceAll('uCamPos()','origin');
  const existing=source.includes('fn integrateAtmosphereSegmentAt(');
  if(existing&&get('integrateAtmosphereSegmentAt').text!==core)throw Error('Point atmosphere core differs');
  const edits=[];let waterMedium=false;
  for(const [name,call,before,after,replacement]of [
    ['glassShadeLeg',calls[0],'if (applyAtm > 0.5)',
      'if (resolved.t >= 0.0 && applyAtm > 0.5)','addSecondaryPathAtmosphereAt(col, ro, rd, dist)'],
    ['continuationComposeLeg',calls[1],'if (parent.skipAtm < 0.5 && leg.applyAtm > 0.5)',
      'if (parent.resolved.t >= 0.0 && parent.skipAtm < 0.5 && leg.applyAtm > 0.5)',
      'addSecondaryPathAtmosphereAt(color, leg.ro, leg.rd, parent.pathDist)'],
    ['continuationComposeStoredLeg',calls[2],`if (${storedParent}.skipAtm < 0.5 && ${storedLeg}.applyAtm > 0.5)`,
      `if (${storedParent}.resolved.t >= 0.0 && ${storedParent}.skipAtm < 0.5 && ${storedLeg}.applyAtm > 0.5)`,
      `addSecondaryPathAtmosphereAt(color, ${storedLeg}.ro, ${storedLeg}.rd, ${storedParent}.pathDist)`],
  ]){
    if(!source.includes(call))continue;
    const range=get(name);
    waterMedium ||= range.text.includes('.waterMode > 0.5') || range.text.includes('composeWaterColor(');
    if(range.text.split(call).length!==2||range.text.split(before).length!==2||source.split(call).length!==2)
      throw Error('Secondary finite path ownership changed: '+name);
    let guard=after;
    if(name==='continuationComposeStoredLeg'&&!range.text.includes(storedParent+'.resolved.t')){
      if(!range.text.includes(storedParent+'.leaf.hit.t'))throw Error('Compact glass hit ownership changed');
      guard=after.replace(storedParent+'.resolved.t',storedParent+'.leaf.hit.t');
    }
    edits.push({...range,text:range.text.replace(before,guard).replace(call,replacement)});
  }
  if(!edits.length)throw Error('Secondary finite path callers missing');
  if(waterMedium){
    if(!source.includes('fn waterContains('))throw Error('Wet secondary finite air requires canonical medium membership');
    // The finite parent stops at the first interface: an underwater origin owns
    // water attenuation, never an overlapping atmospheric segment.
    helper=helper.replace('  let atm =', '  if (waterContains(origin)) { return sceneCol; }\n  let atm =');
  }
  let result=source;
  for(const edit of edits.sort((a,b)=>b.start-a.start))result=result.slice(0,edit.start)+edit.text+result.slice(edit.end);
  return marker+result+'\n'+(existing?'':core+'\n')+helper+'\n';
}
