const visibility='  let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;';
const thickness='  let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);';
const transmission=`  let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;
  let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;
  var sunViewTransmittance = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
    let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
    if (sunViewOd < 0.0) {
      sunViewTransmittance = vec3f(0.0);
    } else {
      sunViewTransmittance = exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
  }
`;
const declaration=access=>`struct PrimarySkyViewState { value: vec4f, }
@group(3) @binding(0) var<${access}> primarySkyViewState: PrimarySkyViewState;
`;
const replaceOnce=(source,from,to)=>{
  if(source.split(from).length!==2)throw Error('Primary sky view policy changed');
  return source.replace(from,to);
};

/** Experimental exact per-view factoring, not a spatial/temporal approximation.
 * Host must run producer after current scene/refit publication using the SAME
 * immutable view uniforms and geometry, and retain one 16B state per view.
 * Default factories and runtime routing remain unchanged until qualification.
 */
export function splitPrimarySkyViewWGSL(source,{functionRange,selectStageModuleSource}={}){
  if(typeof source!=='string'||typeof functionRange!=='function'||typeof selectStageModuleSource!=='function')
    throw TypeError('Canonical WGSL and shared syntax selector required');
  source=source.replaceAll('\r\n','\n');
  if(/@group\s*\(\s*3\s*\)|\bPrimarySkyViewState\b|\bprimarySkyViewState\b|\bprimarySkyViewPrepareMain\b/.test(source))
    throw Error('Primary sky view binding/name collision');
  const original=functionRange(source,'getPrimarySkyColorFromProMiss').text;
  if(!original.startsWith('fn getPrimarySkyColorFromProMiss(rd: vec3f) -> vec3f {'))
    throw Error('Primary sky view signature changed');
  let consumer=replaceOnce(original,visibility,'  let sunVisible = primarySkyViewState.value.w * skyVisible;');
  consumer=replaceOnce(consumer,transmission,'  let sunViewTransmittance = primarySkyViewState.value.xyz;\n');
  // Keep every ray-dependent statement, branch and F32 operation in place.
  // Read as uniform to avoid adding a ninth storage-buffer binding to Direct.
  const consumerSource=declaration('uniform')+replaceOnce(source,original,consumer);
  const producerEntry=`
@compute @workgroup_size(1)
fn primarySkyViewPrepareMain() {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let visibility = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir);
${thickness}
${transmission}  primarySkyViewState.value = vec4f(sunViewTransmittance, visibility);
}
`;
  const producer=selectStageModuleSource(declaration('storage, read_write')+source+producerEntry,'primarySkyViewPrepareMain');
  const selectedConsumer=selectStageModuleSource(consumerSource,'directMain');
  return Object.freeze({producer,consumer:selectedConsumer,
    producerEntryPoint:'primarySkyViewPrepareMain',consumerEntryPoint:'directMain',
    abi:Object.freeze({group:3,binding:0,bytes:16,format:'vec4f(transmittance.rgb, visibility)'}),
    scope:'Exact same-view common Sun terms only; no host/default integration or performance acceptance.'});
}
