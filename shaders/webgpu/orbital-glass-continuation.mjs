import {orbitalGlassPaneWGSL} from './orbital-glass-pane.mjs';

// One pending internal ray event. The consumer owns the worklist, opaque query,
// radiance/importance conversion and every unresolved or budget-limited packet.
export const orbitalGlassContinuationWGSL = orbitalGlassPaneWGSL + `
struct OrbitalGlassInternalEvent {
  point: vec3f,
  glassDistance: f32,
  outgoing: vec3f,
  opticalDistance: f32,
  outgoingFlux: vec3f,
  error: f32,
  pendingDirection: vec3f,
  status: u32,
  pendingFlux: vec3f,
  feature: u32,
  absorbedFlux: vec3f,
  pendingMedium: u32,
  opaqueFlux: vec3f,
}

// status:0 invalid input,1 resolved interface,2 unresolved,3 opaque termination.
// opaqueT is a nearest OTHER-object distance on this same original unit ray;
// -1 is a certified miss, never an unknown traversal result. Metres throughout.
fn orbitalGlassInternalEvent(origin: vec3f, direction: vec3f, sourceFeature: u32,
    major: f32, inner: f32, thickness: f32, sourceError: f32,
    incomingFlux: vec3f, glassIor: f32, airIor: f32, absorption: vec3f,
    opaqueT: f32, opaqueError: f32) -> OrbitalGlassInternalEvent {
  var result: OrbitalGlassInternalEvent;
  result.point = origin;
  result.pendingDirection = direction;
  result.pendingFlux = incomingFlux;
  result.pendingMedium = 1u;
  result.feature = sourceFeature;
  result.error = sourceError;
  if (!(major >= 10000.0 && major <= 100000000.0 && inner >= 8.0
      && inner + thickness <= 2048.0 && major > 32.0 * (inner + thickness)
      && thickness >= 0.001 && thickness <= 0.2 && all(abs(origin) <= vec3f(4096.0))
      && all(abs(direction) <= vec3f(1.001)) && abs(dot(direction, direction) - 1.0) <= 0.00002
      && (sourceFeature == 1u || sourceFeature == 2u)
      && sourceError >= 0.0 && sourceError <= 0.005
      && all(incomingFlux >= vec3f(0.0)) && all(incomingFlux <= vec3f(1.0))
      && all(absorption >= vec3f(0.0)) && all(absorption <= vec3f(1000000.0))
      && glassIor >= 0.125 && glassIor <= 8.0 && airIor >= 0.125 && airIor <= 8.0
      && (opaqueT == -1.0 || opaqueT >= 0.0 && opaqueT <= 1.0e12)
      && opaqueError >= 0.0 && opaqueError <= 0.005)) { return result; }
  result.status = 2u;
  let sourceRadius = inner + select(0.0, thickness, sourceFeature == 2u);
  if (!(abs(length(orbitalShellProfileLocal(origin, major)) - sourceRadius) <= sourceError)) { return result; }
  let nextFeature = 3u - sourceFeature;
  let radius = inner + select(0.0, thickness, nextFeature == 2u);
  let hit = orbitalShellBoundaryLocal(origin, direction, major, radius, nextFeature, 0.0, 0.5);
  if (hit.status != ORBITAL_SHELL_HIT) { return result; }
  // The near-wall kernel admits only slopeLower>0.25. Propagate the source
  // position uncertainty before deciding which of two events is first.
  let eventError = hit.error + 4.0 * sourceError;
  if (opaqueT >= 0.0 && opaqueT <= hit.t + eventError + opaqueError) {
    if (!(opaqueT + opaqueError < hit.t - eventError)) { return result; }
    let surviving = incomingFlux * exp(-absorption * opaqueT);
    result.point = fma(direction, vec3f(opaqueT), origin);
    result.glassDistance = opaqueT;
    result.opticalDistance = glassIor * opaqueT;
    result.opaqueFlux = surviving;
    result.absorbedFlux = incomingFlux - surviving;
    result.pendingFlux = vec3f(0.0);
    result.error = opaqueError + sourceError;
    result.status = 3u;
    return result;
  }
  let sample = dielectricInterface(direction, -hit.normal, glassIor, airIor);
  if (sample.status != DIELECTRIC_TRANSMIT && sample.status != DIELECTRIC_TIR) { return result; }
  let surviving = incomingFlux * exp(-absorption * hit.t);
  result.point = hit.point;
  result.glassDistance = hit.t;
  result.opticalDistance = glassIor * hit.t;
  result.outgoing = sample.transmitted;
  result.outgoingFlux = surviving * sample.transmittance;
  result.pendingDirection = sample.reflected;
  result.pendingFlux = surviving * sample.fresnel;
  result.absorbedFlux = incomingFlux - surviving;
  result.feature = nextFeature;
  result.error = eventError;
  result.status = 1u;
  return result;
}
`;
