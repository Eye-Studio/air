import { specializeSinglePointReliefSource } from './single-point-relief-source.mjs';
const registration = Object.freeze({ specializeSinglePointReliefSource });
export function registerSinglePointReliefSource(target) {
  if (!target || typeof target !== 'object') throw TypeError('Single point relief registration target');
  if (target.EngineSinglePointReliefSource
      && target.EngineSinglePointReliefSource.specializeSinglePointReliefSource !== specializeSinglePointReliefSource) {
    throw Error('Conflicting single point relief source registration');
  }
  target.EngineSinglePointReliefSource = registration;
  return registration;
}
