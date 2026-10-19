import {orbitalShellBoundaryWGSL} from './orbital-shell-boundary.mjs';
import {dielectricInterfaceWGSL} from './dielectric-interface.mjs';

// One ballistic path across two real interfaces, plus its explicit pending
// internal reflection. A caller must consume pendingFlux; this is not a BSDF sum.
export const orbitalGlassPaneWGSL = orbitalShellBoundaryWGSL + dielectricInterfaceWGSL + `
struct OrbitalGlassPaneSample {
  reflected: vec3f,
  reflectedFlux: f32,
  transmitted: vec3f,
  transmittedFlux: f32,
  exitPoint: vec3f,
  glassDistance: f32,
  pendingDirection: vec3f,
  pendingFlux: f32,
  error: f32,
  status: u32,
  exitFeature: u32,
  pendingMedium: u32,
}

fn orbitalGlassPane(firstPoint: vec3f, direction: vec3f, firstFeature: u32,
    major: f32, innerRadius: f32, wallThickness: f32, firstError: f32,
    airIor: f32, glassIor: f32) -> OrbitalGlassPaneSample {
  var result: OrbitalGlassPaneSample;
  if (!(major >= 10000.0 && major <= 100000000.0 && innerRadius >= 8.0
      && innerRadius + wallThickness <= 2048.0 && major > 32.0 * (innerRadius + wallThickness)
      && wallThickness >= 0.001 && wallThickness <= 0.2 && all(abs(firstPoint) <= vec3f(4096.0))
      && (firstFeature == 1u || firstFeature == 2u) && firstError >= 0.0 && firstError <= 0.005)) { return result; }
  let firstRadius = innerRadius + select(0.0, wallThickness, firstFeature == 2u);
  if (!(abs(length(orbitalShellProfileLocal(firstPoint,major)) - firstRadius) <= firstError)) { return result; }
  let geometricNormal = orbitalShellGradientLocal(firstPoint,major)
    * select(-1.0,1.0,firstFeature == 2u);
  let entry = dielectricInterface(direction,geometricNormal,airIor,glassIor);
  if (entry.status == DIELECTRIC_INVALID) { return result; }
  result.status = 2u;
  result.pendingFlux = 1.0;
  result.error = firstError;
  result.pendingDirection = normalize(direction);
  result.exitPoint = firstPoint;
  if (entry.status == DIELECTRIC_CRITICAL) { return result; }
  result.reflected = entry.reflected;
  result.reflectedFlux = entry.fresnel;
  result.pendingFlux = entry.transmittance;
  result.pendingDirection = entry.transmitted;
  result.pendingMedium = 1u;
  if (entry.status == DIELECTRIC_TIR) { result.status = 1u; return result; }
  let nextFeature = 3u - firstFeature;
  let nextRadius = innerRadius + select(0.0,wallThickness,nextFeature == 2u);
  let boundary = orbitalShellBoundaryLocal(firstPoint,entry.transmitted,major,nextRadius,nextFeature,0.0,0.5);
  if (boundary.status != ORBITAL_SHELL_HIT) { return result; }
  result.exitPoint = boundary.point;
  result.glassDistance = boundary.t;
  result.error = firstError + boundary.error;
  result.exitFeature = nextFeature;
  // Boundary normals point out of glass; exit refraction requires the incident side.
  let exit = dielectricInterface(entry.transmitted,-boundary.normal,glassIor,airIor);
  if (exit.status != DIELECTRIC_TRANSMIT && exit.status != DIELECTRIC_TIR) { return result; }
  result.pendingDirection = exit.reflected;
  result.pendingFlux = entry.transmittance * exit.fresnel;
  result.transmitted = exit.transmitted;
  result.transmittedFlux = entry.transmittance * exit.transmittance;
  result.status = 1u;
  return result;
}
`;


