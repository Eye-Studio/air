import {applyScreenReflectionGeometry} from './screen-reflection-geometry.mjs';

const api=Object.freeze({applyScreenReflectionGeometry});
export function registerScreenReflectionGeometry(target) {
  if (!target || typeof target !== 'object') throw TypeError('Screen reflection registration target');
  if (target.EngineScreenReflectionGeometry
      && target.EngineScreenReflectionGeometry.applyScreenReflectionGeometry !== applyScreenReflectionGeometry) {
    throw Error('Conflicting screen reflection geometry registration');
  }
  target.EngineScreenReflectionGeometry=api;
  return api;
}
