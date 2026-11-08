import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from './optical-temporal-resolve.mjs';
import { createOpticalTemporalBorrowedGuidesWGSL } from './optical-temporal-borrowed-guides.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Sparse optical temporal source boundary drift');
  return source.replace(before, after);
}

/** Physical samples only contribute where bit 0 is set. Absence carries valid
 * reprojected history without adding a sample; fallback never enters the mean.
 * Demand/scene/guides must describe the same immutable submitted snapshot. */
export function createOpticalTemporalSparseResolveWGSL(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Reflect.ownKeys(options).some(k => k !== 'borrowed')) throw TypeError('Sparse optical resolve options');
  const { borrowed = false } = options;
  if (typeof borrowed !== 'boolean') throw TypeError('Sparse borrowed must be boolean');
  let source = borrowed ? createOpticalTemporalBorrowedGuidesWGSL() : createOpticalTemporalResolveWGSL();
  source = once(source, '@group(0) @binding(1) var currentSample:texture_2d<f32>;',
    '@group(0) @binding(1) var currentSample:texture_2d<f32>;\n@group(0) @binding(14) var physicalDemand:texture_2d<u32>;');
  source = once(source, '  if(any(textureDimensions(currentSample)!=dims)||any(textureDimensions(currentGuide)!=dims)||',
    '  if(any(textureDimensions(physicalDemand)!=(dims+7u)/8u)||\n    any(textureDimensions(currentSample)!=dims)||any(textureDimensions(currentGuide)!=dims)||');
  source = once(source, '  let p=vec2i(id.xy); let sample=textureLoad(currentSample,p,0);', `  let p=vec2i(id.xy);
  let present=(textureLoad(physicalDemand,vec2i(id.xy/8u),0).r&1u)!=0u;
  var sample=vec4f(0.0);
  if(present){sample=textureLoad(currentSample,p,0);}`);
  source = once(source, '  let good=finite4(sample)&&validGuide(g,n);',
    '  let guideValid=validGuide(g,n);\n  let good=guideValid&&(!present||finite4(sample));');
  const canonicalResult = `  if(good) {
    result=vec4f(sample.rgb,1.0);
    // Do not let a tiny surviving tap carry an entire old aperture estimate.
    if(weight>=0.5&&count>0.0) {
      let history=min(count/weight,f32(settings.maxHistory-1u));
      result=vec4f((sum/count*history+sample.rgb)/(history+1.0),history+1.0);
    }
  }`;
  source = once(source, canonicalResult, `  if(good) {
    if(present) {
      result=vec4f(sample.rgb,1.0);
      // Do not let a tiny surviving tap carry an entire old aperture estimate.
      if(weight>=0.5&&count>0.0) {
        let history=min(count/weight,f32(settings.maxHistory-1u));
        result=vec4f((sum/count*history+sample.rgb)/(history+1.0),history+1.0);
      }
    } else if(weight>=0.5&&count>0.0) {
      result=vec4f(sum/count,min(count/weight,f32(settings.maxHistory)));
    }
  }`);
  return source;
}

/** Sparse display only. Missing/invalid estimates use fallback without sample
 * counts. Unsupported display values are not emitted; absent valid fallback
 * channels use zero, never a clamp. Selected valid sample alpha wins. */
export function createOpticalTemporalSparseDisplayWGSL() {
  let source = createOpticalTemporalDisplayWGSL();
  source = once(source, '@group(0) @binding(2) var display:texture_storage_2d<rgba16float,write>;',
    '@group(0) @binding(2) var display:texture_storage_2d<rgba16float,write>;\n@group(0) @binding(3) var fallback:texture_2d<f32>;\n@group(0) @binding(4) var physicalDemand:texture_2d<u32>;');
  source = once(source, 'any(textureDimensions(sample)!=dims)){return;}',
    'any(textureDimensions(sample)!=dims)||any(textureDimensions(fallback)!=dims)||any(textureDimensions(physicalDemand)!=(dims+7u)/8u)){return;}');
  source = once(source, '  let p=vec2i(id.xy); textureStore(display,p,vec4f(textureLoad(mean,p,0).rgb,textureLoad(sample,p,0).a));', `  let p=vec2i(id.xy);
  let estimate=textureLoad(mean,p,0); let base=textureLoad(fallback,p,0);
  var color=vec3f(0.0); var alpha=0.0;
  if(all(abs(base)<=vec4f(65504.0))){color=base.rgb;alpha=base.a;}
  if(all(abs(estimate.rgb)<=vec3f(65504.0))&&estimate.w>=1.0&&estimate.w<=64.0){color=estimate.rgb;}
  let present=(textureLoad(physicalDemand,vec2i(id.xy/8u),0).r&1u)!=0u;
  if(present) {
    let current=textureLoad(sample,p,0);
    if(all(abs(current)<=vec4f(65504.0))){alpha=current.a;}
  }
  textureStore(display,p,vec4f(color,alpha));`);
  return source;
}
