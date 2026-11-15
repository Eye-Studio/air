/** Opt-in COVERED-pixel primary query. Invalid seeds are unresolved, not sky:
 * a separate canonical pass must handle them. Original functions stay intact. */
export function withRasterSeededPrimary(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function'||source.includes('traceCoveredPrimaryWithTerrainSeed'))
    throw TypeError('Fresh canonical scene source required');
  const opaque=functionRange(source,'traceOpaqueSceneResult'),scene=functionRange(source,'traceSceneResult');
  if(!opaque||!scene||scene.text.includes('intersectWaterSurface(')||opaque.text.includes('intersectOrbitalHoops('))
    throw Error('Dry nonorbital planetary primary source required');
  const header='fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {';
  const init='  var hit = makeHit();';
  const body='  let bodyHit = intersectGravityBodyHit(ro, rd);';
  const result='  return SceneTraceResult(hit, tBody);';
  const original=opaque.text;
  for(const anchor of [header,init,body,result])if(original.split(anchor).length!==2)
    throw Error('Canonical seeded-primary anchor drift');
  const at=original.indexOf(body);
  // Canonical objects win equal-distance ties: apply the terrain only afterward.
  const clone=original.slice(0,at)+'  if (hit.t < 0.0 || seed.t < hit.t) { hit = seed; }\n  return SceneTraceResult(hit, seed.t);\n}';
  const seeded=clone.replace(header,'fn traceOpaqueSceneSeededResult(ro: vec3f, rd: vec3f, skipRing: f32, seed: Hit) -> SceneTraceResult {');
  return source+'\n'+seeded+'\nstruct RasterCoveredPrimaryResult { hit:Hit, resolved:bool, };'+RASTER_SEED_VALIDATION_WGSL+`fn traceCoveredPrimaryWithTerrainSeed(ro:vec3f,rd:vec3f,seed:Hit,seedAdmitted:bool)->RasterCoveredPrimaryResult{
 if(!seedAdmitted||!rasterSeedValid(seed)){return RasterCoveredPrimaryResult(makeHit(),false);}
 return RasterCoveredPrimaryResult(traceOpaqueSceneSeededResult(ro,rd,0.0,seed).hit,true);
}
`;
}

export const RASTER_SEED_VALIDATION_WGSL=`
fn rasterSeedFinite(value:f32)->bool{return (bitcast<u32>(value)&0x7f800000u)!=0x7f800000u;}
fn rasterSeedFinite3(value:vec3f)->bool{return all((bitcast<vec3u>(value)&vec3u(0x7f800000u))!=vec3u(0x7f800000u));}
fn rasterSeedValid(seed:Hit)->bool{
 return rasterSeedFinite(seed.t)&&seed.t>0.001&&seed.t<=1.0e9
  &&rasterSeedFinite3(seed.normal)&&abs(dot(seed.normal,seed.normal)-1.0)<0.001
  &&rasterSeedFinite3(seed.color)&&all(seed.color>=vec3f(0.0))
  &&rasterSeedFinite(seed.roughness)&&seed.roughness>=0.0&&seed.roughness<=1.0
  &&rasterSeedFinite(seed.reflectivity)&&seed.reflectivity>=0.0&&seed.reflectivity<=1.0
  &&rasterSeedFinite(seed.emission)&&seed.emission==0.0
  &&rasterSeedFinite(seed.uv.x)&&rasterSeedFinite(seed.uv.y)
  &&seed.isGravityBody==1.0&&seed.isCharacter==0.0&&seed.isRing==0.0&&seed.isWater==0.0&&seed.sphereId == -1.0;
}
`;
