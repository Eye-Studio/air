import { specializePointPairReliefSource } from './point-pair-relief-source.mjs';
const registration = Object.freeze({ specializePointPairReliefSource });
export function registerPointPairReliefSource(target) {
  if (!target || typeof target !== 'object') throw TypeError('Point pair relief registration target');
  if (target.EnginePointPairReliefSource
      && target.EnginePointPairReliefSource.specializePointPairReliefSource !== specializePointPairReliefSource) {
    throw Error('Conflicting point pair relief source registration');
  }
  target.EnginePointPairReliefSource = registration;
  return registration;
}
