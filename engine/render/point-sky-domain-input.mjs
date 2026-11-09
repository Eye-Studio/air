import {describeSkyRadianceField} from './sky-radiance-field-state.mjs';
import {matchesSkyIndirectFrame} from './sky-indirect-frame.mjs';

function validateDomain(data, config, snapshot, maxDistance) {
  if (!(data instanceof Float32Array) || data.length !== 20 || !data.every(Number.isFinite))
    throw TypeError('Point-sky policy must return finite Float32Array(20) or null');
  for (const base of [0, 4, 8, 12]) for (let i = 0; i < 3; i++)
    if (data[base + i] !== config[base + i]) throw TypeError('Point-sky policy frame mismatch');
  const sunUp = snapshot.sunDirection.reduce((sum, v, i) => sum + v * snapshot.up[i], 0);
  if (data[16] !== 1 || data[11] !== Math.fround(snapshot.atmosphereDensity)
    || data[15] !== Math.fround(snapshot.atmosphereThickness)
    || data[17] < 0 || data[17] > maxDistance || data[17] > 1e6
    || data[3] < -1 || data[7] > 1 || data[3] > data[7]
    || sunUp < data[3] || sunUp > data[7] || data[18] > data[19])
    throw TypeError('Point-sky policy domain/profile mismatch');
}

/** Pure packet adapter, not spatial qualification. packInput is an explicit
 * trusted policy; sampled points do not certify a whole 32 m ball. Null means
 * use canonical transport. Typed-array outputs are owned, not frozen GPU data.
 */
export function makePointSkyDomainInput({descriptor, uniforms, renderOrigin, maxDistance,
  bodyRadius, packInput}) {
  if (typeof packInput !== 'function') throw TypeError('Trusted point-sky packInput required');
  if (!(uniforms instanceof Float32Array) || ![124, 128].includes(uniforms.length)
    || !uniforms.every(Number.isFinite)) return null;
  const frame = new Float32Array(128);
  frame.set(uniforms);
  let snapshot;
  try {snapshot = describeSkyRadianceField(descriptor)?.snapshot;}
  catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return null;
    throw error;
  }
  if (!snapshot || !Number.isFinite(bodyRadius) || bodyRadius <= 0
    || !Number.isFinite(Math.fround(bodyRadius)) || snapshot.radius !== bodyRadius
    || snapshot.resolution[0] !== 64 || snapshot.resolution[1] !== 32) return null;
  if (!Array.isArray(renderOrigin) || renderOrigin.length !== 3
    || !Array.from(renderOrigin).every(Number.isFinite)) return null;
  const origin = Object.freeze([...renderOrigin]);
  if (!matchesSkyIndirectFrame({descriptor:snapshot, renderOrigin:origin}, frame,
    {renderOrigin:{x:origin[0], y:origin[1], z:origin[2]}})) return null;
  if (!Number.isFinite(maxDistance) || maxDistance < 0 || maxDistance > 1e6)
    throw TypeError('Finite bounded point-sky distance required');
  const config = new Float32Array(16);
  config.set(snapshot.anchor.map((v, i) => v - origin[i]));
  config.set(snapshot.east, 4);config.set(snapshot.up, 8);config.set(snapshot.north, 12);
  if (!config.every(Number.isFinite)) throw RangeError('Point-sky config overflows F32');
  const packed = packInput(snapshot, origin, maxDistance, true);
  if (packed === null) return null;
  if (!(packed instanceof Float32Array) || packed.length !== 20)
    throw TypeError('Point-sky policy must return finite Float32Array(20) or null');
  const domain = new Float32Array(packed);
  validateDomain(domain, config, snapshot, maxDistance);
  return Object.freeze({frame, config, domain, snapshot, origin});
}
