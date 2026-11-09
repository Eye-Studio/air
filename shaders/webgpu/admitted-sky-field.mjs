import {createPhaseFactoredSkyConsumerWGSL} from './phase-factored-sky-field.mjs';

/** Additional guards occupy the previously unused w lanes of the existing
 * 80-byte domain packet. Default/legacy packets reject rather than interpreting
 * a radiance texture as an admitted phase-free field.
 */
export function createAdmittedSkyFieldConsumerWGSL({canonical, functionRange,
  selectStageModuleSource, bodyRadius, entryPoint='indirectMain'}) {
  if (!Number.isFinite(bodyRadius) || bodyRadius <= 0 || !Number.isFinite(Math.fround(bodyRadius)))
    throw TypeError('Qualified body radius required');
  const source = createPhaseFactoredSkyConsumerWGSL({canonical, functionRange, selectStageModuleSource, entryPoint});
  const range = functionRange(source, 'getDiffuseSkyColorAt');
  const signature = 'fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f {';
  if (range.text.split(signature).length !== 2) throw Error('Guarded point-sky signature changed');
  const radius = String(Math.fround(bodyRadius));
  const guards = `
  let admittedSunUp = dot(normalize(u.sunDirIntensity.xyz), diffuseSkyFieldDomain.up.xyz);
  let admittedHeight = dot(origin - diffuseSkyFieldDomain.anchor.xyz, diffuseSkyFieldDomain.up.xyz);
  if (u.atmosphereParams.x < 0.5 || u.cloudLayer.x >= 0.5
    || uGravityBodyRadius() != f32(${radius})
    || u.atmosphereParams.w != diffuseSkyFieldDomain.up.w
    || u.atmosphereColor.x != diffuseSkyFieldDomain.north.w
    || diffuseSkyFieldDomain.anchor.w > diffuseSkyFieldDomain.east.w
    || diffuseSkyFieldDomain.domain.z > diffuseSkyFieldDomain.domain.w
    || admittedSunUp < diffuseSkyFieldDomain.anchor.w + 0.000001 || admittedSunUp > diffuseSkyFieldDomain.east.w - 0.000001
    || admittedHeight < diffuseSkyFieldDomain.domain.z + 0.0001 || admittedHeight > diffuseSkyFieldDomain.domain.w - 0.0001
    || distance(origin, diffuseSkyFieldDomain.anchor.xyz) > diffuseSkyFieldDomain.domain.y - 0.0001) {
    return getDiffuseSkyColorAtExact(origin, rd);
  }`;
  return selectStageModuleSource(source.replace(range.text, range.text.replace(signature, signature+guards)), entryPoint);
}
