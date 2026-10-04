import { createWaterSecondaryGeometryWGSL } from './water-secondary-geometry.mjs';

const registration = Object.freeze({ createWaterSecondaryGeometryWGSL });

// Classic shader chunks resolve this at factory invocation, after module startup.
export function registerWaterSecondaryGeometry(target) {
  if (!target || typeof target !== 'object') {
    throw new TypeError('Water secondary registration requires a shader global object');
  }
  const existing = target.EngineWaterSecondaryGeometry;
  if (existing && existing.createWaterSecondaryGeometryWGSL !== createWaterSecondaryGeometryWGSL) {
    throw new Error('Conflicting water secondary geometry generator');
  }
  target.EngineWaterSecondaryGeometry = registration;
  return registration;
}
