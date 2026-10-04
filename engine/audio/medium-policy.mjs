/**
 * Platform-neutral acoustic routing, not an atmosphere/chemistry simulation.
 * evaluateAudioMedium({pressurePa, inSuit, listenerContact, atmosphere}, provider)
 * returns air/external, solid-contact, suit and breath gains independently.
 * Known constraint: vacuum cannot carry airborne sound (externalGain === 0).
 * Positive-pressure gain 1 and contact gain 0.25 are empirical synthesis defaults,
 * NOT a pressure-derived attenuation law. Solid coupling needs explicit contact.
 * Optional atmosphere: temperatureK > 0, relativeHumidity in [0,1]. An explicit
 * provider receives validated inputs and returns {gain, lowpassHz, bands}, where
 * bands are [{frequencyHz, absorptionDbPerMeter}]. No optical/composition claims.
 * Bands are metadata for a future propagation backend; no distance law is implied.
 * Evidence: node --test tests/audio-medium-policy.test.mjs.
 */
export function finiteRange(value, name, min, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be finite and in [${min}, ${max}]`);
  }
  return value;
}

export function evaluateAudioMedium({
  pressurePa = 0, inSuit = false, listenerContact = false, atmosphere = {},
} = {}, absorptionFilterProvider) {
  finiteRange(pressurePa, 'pressurePa', 0);
  if (!atmosphere || typeof atmosphere !== 'object' || Array.isArray(atmosphere)) {
    throw new TypeError('atmosphere must be an object');
  }
  const validated = { pressurePa };
  if (atmosphere.temperatureK !== undefined) {
    validated.temperatureK = finiteRange(atmosphere.temperatureK, 'temperatureK', Number.MIN_VALUE);
  }
  if (atmosphere.relativeHumidity !== undefined) {
    validated.relativeHumidity = finiteRange(atmosphere.relativeHumidity, 'relativeHumidity', 0, 1);
  }
  let filter = { gain: 1, lowpassHz: 18000, bands: [] };
  if (absorptionFilterProvider !== undefined) {
    if (typeof absorptionFilterProvider !== 'function') throw new TypeError('provider must be a function');
    const supplied = absorptionFilterProvider(Object.freeze(validated));
    if (!supplied || typeof supplied !== 'object') throw new TypeError('provider must return a filter');
    filter = { ...filter, ...supplied };
  }
  finiteRange(filter.gain, 'filter.gain', 0, 1);
  finiteRange(filter.lowpassHz, 'filter.lowpassHz', 20, 24000);
  if (!Array.isArray(filter.bands)) throw new TypeError('filter.bands must be an array');
  const bands = filter.bands.map(band => Object.freeze({
    frequencyHz: finiteRange(band?.frequencyHz, 'band.frequencyHz', Number.MIN_VALUE),
    absorptionDbPerMeter: finiteRange(band?.absorptionDbPerMeter, 'band.absorptionDbPerMeter', 0),
  }));
  return Object.freeze({
    externalGain: pressurePa === 0 ? 0 : filter.gain,
    solidContactGain: listenerContact === true ? 0.25 : 0,
    suitGain: inSuit === true ? 0.035 : 0,
    breathGain: inSuit === true ? 0.06 : 0,
    lowpassHz: filter.lowpassHz,
    bands: Object.freeze(bands),
  });
}
