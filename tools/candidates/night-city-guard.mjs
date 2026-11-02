// Research only: preserve the canonical daytime/night attenuation and skip only
// the city lookup whose multiplicative contribution is exactly zero.
const before = `    let cityLights = sampleNightTexture(hit.normal);
    let cityLuma = dot(cityLights, vec3f(0.299, 0.587, 0.114));
    let cityMask = smoothstep(0.025, 0.22, cityLuma);
    let cityView = smoothstep(50000.0, 180000.0, uCameraHeight());
    let cityEmission = cityLights * vec3f(1.0, 0.78, 0.48) * cityMask * nightSide * cityView * 5.5;
    outCol = outCol + cityEmission;`;
const after = `    let cityView = smoothstep(50000.0, 180000.0, uCameraHeight());
    if (nightSide != 0.0 && cityView != 0.0) {
      let cityLights = sampleNightTexture(hit.normal);
      let cityLuma = dot(cityLights, vec3f(0.299, 0.587, 0.114));
      let cityMask = smoothstep(0.025, 0.22, cityLuma);
      let cityEmission = cityLights * vec3f(1.0, 0.78, 0.48) * cityMask * nightSide * cityView * 5.5;
      outCol = outCol + cityEmission;
    }`;

export function applyNightCityGuard(source) {
  if (typeof source !== 'string') throw TypeError('Canonical WGSL required');
  const normalized = source.replace(/\r\n/g, '\n');
  if (normalized.split(before).length !== 2) throw Error('Night city policy changed or duplicated');
  return normalized.replace(before, after);
}
