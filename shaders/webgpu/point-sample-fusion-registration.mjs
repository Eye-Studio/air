import { fuseSinglePointTraceSample } from './point-sample-fusion.mjs';
const registration = Object.freeze({ fuseSinglePointTraceSample });
export function registerPointSampleFusion(target) {
  if (!target || typeof target !== 'object') throw TypeError('Point sample fusion registration target');
  if (target.EnginePointSampleFusion
      && target.EnginePointSampleFusion.fuseSinglePointTraceSample !== fuseSinglePointTraceSample) {
    throw Error('Conflicting point sample fusion registration');
  }
  target.EnginePointSampleFusion = registration;
  return registration;
}
