import { applyPositiveExteriorSupportStep } from './global-support-step.mjs';

/** Experimental unfused single-point-v3 certificate; same loop rewrite as globalSupportStep. */
export function useGlobalPositiveFieldInterval(source, range) {
  return applyPositiveExteriorSupportStep(source, range, 'unfused-v3');
}

export function registerGlobalPositiveFieldInterval(scope) {
  if (!scope || typeof scope !== 'object') throw TypeError('Global positive field interval host required');
  if (scope.EngineGlobalPositiveFieldInterval) {
    throw Error('Global positive field interval policy already registered');
  }
  scope.EngineGlobalPositiveFieldInterval = Object.freeze({ useGlobalPositiveFieldInterval });
}