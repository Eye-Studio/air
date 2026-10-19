// Smooth nonabsorbing interface. Fractions are flux, not radiance throughput.
// The caller owns media, geometric-normal orientation and transport mode.
export const dielectricInterfaceWGSL = `
const DIELECTRIC_INVALID: u32 = 0u;
const DIELECTRIC_TRANSMIT: u32 = 1u;
const DIELECTRIC_TIR: u32 = 2u;
const DIELECTRIC_CRITICAL: u32 = 3u;
struct DielectricInterfaceSample {
  reflected: vec3f,
  fresnel: f32,
  transmitted: vec3f,
  transmittance: f32,
  etaRatio: f32,
  status: u32,
}

fn dielectricInterface(direction: vec3f, incidentNormal: vec3f,
    etaIncident: f32, etaTransmitted: f32) -> DielectricInterfaceSample {
  var result: DielectricInterfaceSample;
  if (!(etaIncident >= 0.125 && etaIncident <= 8.0
      && etaTransmitted >= 0.125 && etaTransmitted <= 8.0
      && all(abs(direction) <= vec3f(1.001)) && all(abs(incidentNormal) <= vec3f(1.001))
      && abs(length(direction) - 1.0) <= 0.00002
      && abs(length(incidentNormal) - 1.0) <= 0.00002)) { return result; }
  let rd = normalize(direction);
  let n = normalize(incidentNormal);
  let cosI = clamp(-dot(rd, n), 0.0, 1.0);
  if (dot(rd, n) > 0.0) { return result; }
  result.reflected = normalize(reflect(rd, n));
  result.etaRatio = etaIncident / etaTransmitted;
  // No optical boundary exists between equal-index media, including grazing.
  if (etaIncident == etaTransmitted) {
    result.transmitted = rd;
    result.transmittance = 1.0;
    result.status = DIELECTRIC_TRANSMIT;
    return result;
  }
  // Cross products retain small incident angles that 1-cosI*cosI rounds away.
  let tangent = cross(cross(n, rd), n);
  let eta = result.etaRatio;
  let sinI2 = dot(tangent, tangent);
  let discriminant = fma(-eta * eta, sinI2, 1.0);
  // Do not turn an f32-ambiguous critical interface into straight transmission.
  // This engineering margin is not an exhaustive backend rounding certificate.
  let uncertainty = 128.0 * 0.00000011920928955078125 * max(1.0, eta * eta);
  if (abs(discriminant) <= uncertainty) {
    result.status = DIELECTRIC_CRITICAL;
    return result;
  }
  if (discriminant < 0.0) {
    result.fresnel = 1.0;
    result.status = DIELECTRIC_TIR;
    return result;
  }
  let cosT = sqrt(discriminant);
  let rs = (eta * cosI - cosT) / (eta * cosI + cosT);
  let rp = (cosI - eta * cosT) / (cosI + eta * cosT);
  result.fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
  result.transmittance = 1.0 - result.fresnel;
  result.transmitted = normalize(eta * tangent - cosT * n);
  result.status = DIELECTRIC_TRANSMIT;
  return result;
}
`;


