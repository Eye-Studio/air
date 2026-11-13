import {packStaticSunShadowReceiver,disabledSunShadowReceiver} from './static-sun-shadow-receiver.mjs';

/** Host-declared complete upstream caster domain, not a receiver-in-map test.
 * Opaque generation identities prevent reuse after Sun/geometry replacement.
 * This validates provenance only; the producer owns the coverage proof. */
export function packAtmosphereShadowMapReceiver({coverage=null,geometryGeneration,sunGeneration,...frame}={}){
  if(coverage===null)return disabledSunShadowReceiver();
  if(typeof coverage!=='object'||Array.isArray(coverage)||!Object.isFrozen(coverage)
    ||coverage.kind!=='complete-sun-ray-casters'||typeof coverage.complete!=='boolean')
    throw TypeError('Frozen explicit atmospheric caster coverage required');
  const token=v=>v!==null&&typeof v==='object';
  if(!coverage.complete||!token(geometryGeneration)||!token(sunGeneration)
    ||coverage.geometryGeneration!==geometryGeneration||coverage.sunGeneration!==sunGeneration)
    return disabledSunShadowReceiver();
  return packStaticSunShadowReceiver(frame);
}
