import { splitSpecularBodyQuery } from './specular-body-query-split.mjs';

const registration = Object.freeze({ splitSpecularBodyQuery });
export function registerSpecularBodyQuery(target) {
  if (!target || typeof target !== 'object') throw TypeError('Specular body query registration target');
  if (target.EngineSpecularBodyQuery
      && target.EngineSpecularBodyQuery.splitSpecularBodyQuery !== splitSpecularBodyQuery) {
    throw Error('Conflicting Specular body query registration');
  }
  target.EngineSpecularBodyQuery = registration;
  return registration;
}
