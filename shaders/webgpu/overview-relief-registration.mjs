import { specializeOverviewReliefSource, specializeParentFineReliefSource } from './overview-relief-source.mjs';
const registration = Object.freeze({ specializeOverviewReliefSource, specializeParentFineReliefSource });
export function registerOverviewReliefSource(target) {
  if (!target || typeof target !== 'object') throw TypeError('Overview relief registration target');
  if (target.EngineOverviewReliefSource
      && (target.EngineOverviewReliefSource.specializeOverviewReliefSource !== specializeOverviewReliefSource
        || target.EngineOverviewReliefSource.specializeParentFineReliefSource !== specializeParentFineReliefSource)) {
    throw Error('Conflicting overview relief source registration');
  }
  target.EngineOverviewReliefSource = registration;
  return registration;
}
