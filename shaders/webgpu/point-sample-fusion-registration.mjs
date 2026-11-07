import { fuseSinglePointTraceSample } from './point-sample-fusion.mjs';
import { elideRegionalCoarseParent } from './regional-parent-elision.mjs';
const registration = Object.freeze({ fuseSinglePointTraceSample, elideRegionalCoarseParent });
export function registerPointSampleFusion(target) {
  if (!target || typeof target !== 'object') throw TypeError('Point sample fusion registration target');
  if (target.EnginePointSampleFusion
      && (target.EnginePointSampleFusion.fuseSinglePointTraceSample !== fuseSinglePointTraceSample
        || target.EnginePointSampleFusion.elideRegionalCoarseParent !== undefined
          && target.EnginePointSampleFusion.elideRegionalCoarseParent !== elideRegionalCoarseParent)) {
    throw Error('Conflicting point sample fusion registration');
  }
  target.EnginePointSampleFusion = registration;
  return registration;
}
