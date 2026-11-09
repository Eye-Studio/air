import {describeSkyRadianceField} from './sky-radiance-field-state.mjs';

const descriptorKeys = ['enabled', 'indirectEnabled', 'atmosphereEnabled', 'sunEnabled',
  'bodyId', 'modelRevision', 'bodyCenter', 'radius', 'anchor', 'east', 'up', 'north',
  'sunDirection', 'sunIntensity', 'atmosphereDensity', 'atmosphereThickness', 'resolution'];
const qualificationKeys = ['modelRevision', 'bodyId', 'radius', 'atmosphereDensity',
  'atmosphereThickness', 'resolution', 'anchorAltitudeRange', 'radiusMeters',
  'upOffsetRange', 'sunElevationRange'];
const reject = reason => Object.freeze({admitted:false, reason});

// Read only own data properties: getters, exotic prototypes and array extras
// must not execute code or disappear from the source identity.
function record(value, keys) {
  if (!value || typeof value !== 'object'
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw TypeError('Expected record');
  const properties = Object.getOwnPropertyDescriptors(value);
  const actual = Reflect.ownKeys(properties);
  if (actual.length !== keys.length || actual.some(key => !keys.includes(key))) throw TypeError('Unexpected fields');
  const copy = {};
  for (const key of keys) {
    const property = properties[key];
    if (!property || !Object.hasOwn(property, 'value') || !property.enumerable) throw TypeError('Expected data field');
    copy[key] = property.value;
  }
  return copy;
}

function numbers(value, length) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length !== length) throw TypeError('Expected dense numeric array');
  const properties = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(properties).length !== length + 1) throw TypeError('Unexpected array fields');
  return Object.freeze(Array.from({length}, (_, i) => {
    const property = properties[i];
    if (!property || !Object.hasOwn(property, 'value') || !property.enumerable
      || !Number.isFinite(property.value)) throw TypeError('Expected finite array entry');
    return property.value;
  }));
}

function range(value, min = -Infinity, max = Infinity) {
  const result = numbers(value, 2);
  if (result[0] > result[1] || result[0] < min || result[1] > max) throw RangeError('Unsupported range');
  return result;
}

/** Pure admission for trusted, tracked sampled qualification, not a universal
 * spatial accuracy proof. Rejections require canonical transport, never reuse.
 * Solar ranges are degrees; altitude, offsets and radius are meters.
 */
export function admitSkyRadianceField(input) {
  let request, descriptor, capabilities, qualification, described;
  try { request = record(input, ['descriptor', 'capabilities', 'qualification']); }
  catch { return reject('invalid-request'); }
  try {
    descriptor = record(request.descriptor, descriptorKeys);
    for (const key of ['bodyCenter', 'anchor', 'east', 'up', 'north', 'sunDirection']) {
      descriptor[key] = numbers(descriptor[key], 3);
    }
    descriptor.resolution = numbers(descriptor.resolution, 2);
    // Validate the entire descriptor even when a feature is disabled.
    for (const key of ['enabled', 'indirectEnabled', 'atmosphereEnabled', 'sunEnabled']) {
      if (typeof descriptor[key] !== 'boolean') throw TypeError('Expected boolean');
    }
    describeSkyRadianceField({...descriptor, enabled:true, indirectEnabled:true, atmosphereEnabled:true});
    described = describeSkyRadianceField(descriptor);
  } catch { return reject('invalid-descriptor'); }
  if (!described || !descriptor.sunEnabled || descriptor.sunIntensity === 0
    || descriptor.atmosphereDensity === 0) return reject('disabled');
  try {
    capabilities = record(request.capabilities, ['worldGeometry', 'globalRelief', 'cloudTransport']);
    if (Object.values(capabilities).some(value => typeof value !== 'boolean')) throw TypeError('Expected boolean');
  } catch { return reject('invalid-capabilities'); }
  if (capabilities.worldGeometry !== true || capabilities.globalRelief !== false
    || capabilities.cloudTransport !== false) return reject('unsupported-capabilities');
  try {
    qualification = record(request.qualification, qualificationKeys);
    for (const key of ['modelRevision', 'bodyId']) {
      if (typeof qualification[key] !== 'string' || !qualification[key]) throw TypeError('Expected identity');
    }
    for (const key of ['radius', 'atmosphereDensity', 'atmosphereThickness', 'radiusMeters']) {
      if (!Number.isFinite(qualification[key]) || qualification[key] < 0) throw TypeError('Expected finite value');
    }
    if (qualification.radius <= 0 || qualification.atmosphereDensity <= 0
      || qualification.atmosphereThickness <= 0 || qualification.radiusMeters > 32) throw RangeError('Unsupported profile');
    qualification.resolution = numbers(qualification.resolution, 2);
    if (qualification.resolution[0] !== 64 || qualification.resolution[1] !== 32) throw RangeError('Unsupported resolution');
    qualification.anchorAltitudeRange = range(qualification.anchorAltitudeRange);
    qualification.upOffsetRange = range(qualification.upOffsetRange, -8.01, 8.01);
    qualification.sunElevationRange = range(qualification.sunElevationRange, 2, 89);
  } catch { return reject('invalid-qualification'); }
  const snapshot = described.snapshot;
  for (const key of ['modelRevision', 'bodyId', 'radius', 'atmosphereDensity', 'atmosphereThickness']) {
    if (snapshot[key] !== qualification[key]) return reject('qualification-mismatch');
  }
  if (snapshot.resolution.some((value, i) => value !== qualification.resolution[i])) return reject('qualification-mismatch');
  const anchorAltitude = Math.hypot(...snapshot.anchor.map((value, i) => value - snapshot.bodyCenter[i])) - snapshot.radius;
  const sunUp = snapshot.sunDirection.reduce((sum, value, i) => sum + value * snapshot.up[i], 0);
  const [minAltitude, maxAltitude] = qualification.anchorAltitudeRange;
  if (!Number.isFinite(anchorAltitude) || anchorAltitude < minAltitude || anchorAltitude > maxAltitude) return reject('outside-altitude');
  const [minSunUp, maxSunUp] = qualification.sunElevationRange.map(degrees => Math.sin(degrees * Math.PI / 180));
  if (!Number.isFinite(sunUp) || sunUp < minSunUp || sunUp > maxSunUp) return reject('outside-solar-domain');
  return Object.freeze({admitted:true, descriptorKey:described.key,
    qualificationKey:JSON.stringify(qualification), modelRevision:snapshot.modelRevision, bodyId:snapshot.bodyId,
    minSunUp, maxSunUp, minUpOffset:qualification.upOffsetRange[0],
    maxUpOffset:qualification.upOffsetRange[1], radiusMeters:qualification.radiusMeters});
}
