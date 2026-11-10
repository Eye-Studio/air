import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restorePreRegionalManifest} from './regional-manifest-revision.mjs';
import {restorePreRgbRuntimeManifest} from './rgb-runtime-manifest-revision.mjs';
// Historical source reconstruction only, never a runtime rendering policy.
const radiometry = `
const STAR_REFERENCE_SOLID_ANGLE: f32 = 0.3 * 3.141592653589793
  * (0.72 * 0.105 * 0.105 + 1.95 * 0.205 * 0.205) / (54.0 * 108.0);
const STAR_ZERO_POINT_IRRADIANCE: f32 = (36.0 * SOLAR_IRRADIANCE_PER_UNIT) * (2.518021002e-8 / 1361.0);
const STAR_RADIANCE_SCALE: f32 = STAR_ZERO_POINT_IRRADIANCE / STAR_REFERENCE_SOLID_ANGLE;
`;

export function restoreIllustrativeStellarSource(source) {
  return source.replaceAll(radiometry, '')
    .replaceAll('return stars * STAR_RADIANCE_SCALE;', 'return stars;')
    .replaceAll('(1.0 - smoothstep(0.0, 0.105, length(d)))', 'smoothstep(0.105, 0.0, length(d))')
    .replaceAll('(1.0 - smoothstep(0.0, 0.205, length(d)))', 'smoothstep(0.205, 0.0, length(d))')
    .replaceAll('  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible;',
      '  let cameraSunFade = 1.0 - sunVisible * 0.55;\n'
      + '  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible * cameraSunFade;');
}

export function restorePreStellarRuntimeManifest(source) {
  source=restorePreRgbRuntimeManifest(source);
  if(source.includes('EngineRegionalReliefSource'))source=restorePreRegionalManifest(source);
  const sha=value=>createHash('sha256').update(value).digest('hex');
  const before='c4e60d0c7de05f960acbf8d7c049cc10efab713a3bedb3dbe28f7b5d6470d28f';
  if(sha(source)===before)return source;
  assert.equal(sha(source),'97210fe758bce76056566782d113ac4b5b0d75fe51b5ecc62f92b1f0d9b3f9d6','Unreviewed stellar manifest');
  const start=source.indexOf('  function createRuntimeRaySourceProvider(ray) {');
  const end=source.indexOf('  window.EngineRayPassManifest = {',start);
  assert.ok(start>=0&&end>start);
  source=(source.slice(0,start)+source.slice(end)).replace('    createRuntimeRaySourceProvider,\n','');
  assert.equal(sha(source),before,'Exact pre-stellar manifest restoration');
  return source;
}
