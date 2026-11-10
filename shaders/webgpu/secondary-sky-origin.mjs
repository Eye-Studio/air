const marker='// secondarySkyOrigin:v1\n';

/** Opt-in transport correction. Derive all medium/visibility math from the
 * canonical chunks; primary camera sky and GPU contracts remain unchanged.
 */
export function useSecondarySkyOrigins(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function'||source.includes(marker))
    throw TypeError('Fresh secondary sky source required');
  const call= /getSkyColor\((?:leaf\.rd|rd)\)/;
  if(!call.test(source))return source;
  if(source.includes('apertureStateCameraPos('))throw Error('Correct secondary sky before optical camera adaptation');
  if(!source.includes('STAR_RADIANCE_SCALE'))throw Error('Radiometric sky source required');
  const get=name=>{
    const range=functionRange(source,name);
    if(!range||source.slice(range.start,range.end)!==range.text)throw Error('Sky function range changed: '+name);
    return range.text;
  };
  const core=get('getSkyColorInternal');
  const signature='fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {';
  const glare='let frameGlow = sunInCameraFrame(sunDir);';
  if(!core.startsWith(signature)||core.split(glare).length!==2)throw Error('Canonical sky origin policy changed');
  const secondary=core.replace(signature,'fn getSecondarySkyColorAt(origin: vec3f, rd: vec3f) -> vec3f {\n  let allowClouds = 0.0;')
    .replaceAll('uCamPos()','origin')
    .replace('sunVisibilityFromCamera(sunDir)','secondarySunVisibilityAt(origin, sunDir)')
    .replace('sunVisibilityFromScene(sunDir)','secondarySceneSunVisibilityAt(origin, sunDir)')
    .replace('integrateAtmosphereSegment(rd, bodyBlockRay, false)','integrateAtmosphereSegmentAt(origin, rd, bodyBlockRay, false)')
    // Lens glare belongs to the observer's optical pass, not reflected radiance.
    .replace(glare,'let frameGlow = 0.0;');
  if(secondary.includes('uCamPos()')||!secondary.includes('integrateAtmosphereSegmentAt(origin, rd,'))
    throw Error('Secondary atmosphere origin changed');
  const visibility=get('sunVisibilityFromCamera').replace('fn sunVisibilityFromCamera(sunDir: vec3f)',
    'fn secondarySunVisibilityAt(origin: vec3f, sunDir: vec3f)').replaceAll('uCamPos()','origin');
  const scene=get('sunVisibilityFromScene').replace('fn sunVisibilityFromScene(sunDir: vec3f)',
    'fn secondarySceneSunVisibilityAt(origin: vec3f, sunDir: vec3f)').replaceAll('uCamPos()','origin');
  const atmosphere=get('integrateAtmosphereSegment').replace('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool)',
    'fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)').replaceAll('uCamPos()','origin');
  const existing=source.includes('fn integrateAtmosphereSegmentAt(');
  if(existing&&get('integrateAtmosphereSegmentAt')!==atmosphere)throw Error('Point atmosphere core differs');
  const edits=[];
  for(const match of source.matchAll(/\bfn ([A-Za-z_]\w*)\(/g)){
    const range=functionRange(source,match[1]),block=range.text;
    if(!call.test(block))continue;
    const header=block.slice(0,block.indexOf('{'));
    if(block.includes('getSkyColor(rd)')&&!/\bro:\s*vec3f\b/.test(header))
      throw Error('Secondary sky caller lacks explicit origin');
    edits.push({...range,text:block.replaceAll('getSkyColor(leaf.rd)','getSecondarySkyColorAt(leaf.ro, leaf.rd)')
      .replaceAll('getSkyColor(rd)','getSecondarySkyColorAt(ro, rd)')});
  }
  if(!edits.length)throw Error('Secondary sky call sites missing');
  let edited=source;
  for(const edit of edits.sort((a,b)=>b.start-a.start))edited=edited.slice(0,edit.start)+edit.text+edited.slice(edit.end);
  return marker+edited+'\n'+visibility+'\n'+scene+'\n'+(existing?'':atmosphere+'\n')+secondary+'\n';
}
