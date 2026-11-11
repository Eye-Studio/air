import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context={window:{}};
vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const defaultSelector=context.window.EngineWgslModuleSelector;
const names=['getSkyColorInternal','getPrimarySkyColorFromProMiss','getPrimarySkyColorResolved','resolvedSky'];
const body=`    let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
    let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
    if (sunViewOd < 0.0) {
      sunViewTransmittance = vec3f(0.0);
    } else {
      sunViewTransmittance = exp(-(betaR + betaM * 0.35) * sunViewOd);
    }
  }
  let sunViewLuma = dot(sunViewTransmittance, vec3f(0.299, 0.587, 0.114));
`;
const base='  let sunGlareBase = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation;\n';
const admitted=base+`  var sunViewTransmittance = vec3f(1.0);
  // Exact zero only: retain every nonzero disk and glare contribution.
  if (u.atmosphereParams.z > 0.5 && (disk != 0.0 || sunGlareBase != 0.0)) {
`+body+'  let sunGlare = sunGlareBase * sunViewLuma;';
const oldTransmission='  var sunViewTransmittance = vec3f(1.0);\n  if (u.atmosphereParams.z > 0.5) {\n'+body;
const anchor='  let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;\n';
function restoreOne(source){
  const query='opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)';
  const variants=[null,'skyQueries.y'];
  const count=variants.reduce((n,q)=>n+source.split(q?admitted.replace(query,q):admitted).length-1,0);
  if(count!==1||source.split(anchor).length!==2)throw Error('Unreviewed sky camera admission change');
  for(const q of variants){
    const block=q?admitted.replace(query,q):admitted,old=q?oldTransmission.replace(query,q):oldTransmission;
    if(source.includes(block))return source.replace(block,
      '  let sunGlare = (core + veil + skirt) * visibilityGlow * apertureGlow * glowSetting * airGlowAttenuation * sunViewLuma;')
      .replace(anchor,anchor+old);
  }
  throw Error('Missing sky admission block');
}

/** Test-only exact inverse, never runtime assembly. Every named camera function
 * must match one reviewed hunk; all surrounding bytes remain authenticated by
 * the original archive hashes. Supports standalone modules with both clones.
 */
export function restoreSkyCameraAdmission(source,selector=defaultSelector){
  if(typeof source!=='string'||typeof selector?.functionRange!=='function'||typeof selector?.maskStageComments!=='function')
    throw TypeError('Historical sky source and selector required');
  source=source.replaceAll('\r\n','\n');
  // Retained source-file receipts contain the template plus JS clone scaffolding,
  // not a standalone WGSL module. Restore that factory's sole exact hunk only.
  if(source.startsWith('(function () {\n  function createRaySkyWGSL('))return restoreOne(source);
  const masked=selector.maskStageComments(source),ranges=[];
  for(const name of names)if(new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(masked)){
    const range=selector.functionRange(source,name);
    if(range.text.includes('sunGlareBase')||range.text.includes(anchor))ranges.push({...range,restored:restoreOne(range.text)});
  }
  if(!ranges.length)throw Error('Missing sky admission block');
  let output=source;
  for(const range of ranges.sort((a,b)=>b.start-a.start))output=output.slice(0,range.start)+range.restored+output.slice(range.end);
  if(selector.maskStageComments(output).includes('sunGlareBase'))throw Error('Unreviewed sky admission location');
  return output;
}
export const restoreSkyCameraAdmissionIfPresent=(source,selector=defaultSelector)=>selector.maskStageComments(source).includes('sunGlareBase')
  ?restoreSkyCameraAdmission(source,selector):source;
