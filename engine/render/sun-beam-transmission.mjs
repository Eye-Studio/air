import { createLocalFogVolume, localFogOpticalDepth } from '../world/local-fog-volume.mjs';

const vector = (value, name) => {
  const result = Array.isArray(value) ? Array.from(value) : ['x', 'y', 'z'].map(key => value?.[key]);
  if (result.length !== 3 || !result.every(Number.isFinite)) throw new TypeError(`Finite ${name} vec3 required`);
  return result;
};

/** Directional local-medium transmission from one actual view toward the Sun.
 * view.renderOrigin is F64 world metres; view.camPos is its local metre offset.
 * sunDirection points TOWARD the Sun and is normalized here. null volume is OFF.
 * This is a pencil beam, NOT a finite-disk average, solid visibility, atmospheric
 * extinction, scattering source, or permission to scale global sunIntensity.
 */
export function computeSunBeamTransmission({ volume = null, view, sunDirection } = {}) {
  const anchor = vector(view?.renderOrigin, 'view render origin');
  const offset = vector(view?.camPos ?? [0, 0, 0], 'view camera offset');
  const sun = vector(sunDirection, 'Sun direction'), length = Math.hypot(...sun);
  if (!(length >= 1e-12) || !Number.isFinite(length)) throw new RangeError('Nonzero representable Sun direction required');
  const direction = sun.map(value => value / length);
  if (volume === null) return Object.freeze({ opticalDepth: 0, transmission: 1 });
  if (volume?.kind !== 'local-fog-ellipsoid-v1') throw new TypeError('Canonical local fog volume required');
  const canonical = createLocalFogVolume(volume);
  if (canonical.extinction !== volume.extinction) throw new TypeError('Canonical local fog extinction required');
  // Never form anchor + offset in world space: that can erase the local offset.
  const origin = anchor.map((value, i) => (value - canonical.center[i]) + offset[i]);
  // The entire ellipsoid lies within this sphere. The forward endpoint is past
  // every possible crossing, so the finite analytic API cannot truncate fog.
  const distance = Math.hypot(...origin) + Math.max(...canonical.radii);
  if (!Number.isFinite(distance) || distance > 1e9) throw new RangeError('Sun beam exceeds analytic fog distance domain');
  const opticalDepth = localFogOpticalDepth({ ...canonical, center: [0, 0, 0] }, origin, direction, distance);
  if (!Number.isFinite(opticalDepth)) throw new RangeError('Nonfinite Sun beam optical depth');
  return Object.freeze({ opticalDepth, transmission: Math.exp(-opticalDepth) });
}
