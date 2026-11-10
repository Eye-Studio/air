/** Rejected tools-only solar caller prefix. Never register with runtime hosts. */
export function useSolarShellDemand(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || source.includes('fn solarShellBodyDistance(')) {
    throw TypeError('Unmodified solar source and selector required');
  }
  const optical = functionRange(source, 'opticalDepthToSun');
  const anchor = '  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);';
  if (optical.text.split(anchor).length !== 2) throw Error('Solar shell caller changed');
  for (const name of ['intersectGravityBody', 'intersectGravityBodyShellRange', 'intersectTerrainPatch', 'terrainExplicitRayMinT']) {
    functionRange(source, name);
  }
  if (!source.includes('var<storage, read> globalRelief: array<f32>;')) throw Error('Global relief binding required');
  const helper = `
fn solarShellBodyDistance(ro: vec3f, rd: vec3f) -> f32 {
  if (arrayLength(&globalRelief) >= 16u && uGravityBodyRadius() >= 0.5) {
    let sphere = intersectGravityBodyShellRange(ro, rd, uGravityBodyRadius());
    let outer = intersectGravityBodyShellRange(ro, rd, uGravityBodyRadius() + globalRelief[5]);
    // Exact existing clipping conditions, not a new geometric approximation.
    if (sphere.x <= 0.01 && sphere.y <= 0.01 && outer.y < 0.01) {
      let minT = terrainExplicitRayMinT(ro);
      let terrain = intersectTerrainPatch(ro, rd, minT, 1.0e12);
      return select(-1.0, terrain.x, terrain.x > minT);
    }
  }
  return intersectGravityBody(ro, rd);
}
`;
  return source.slice(0, optical.start) + optical.text.replace(anchor,
    '  let blocked = solarShellBodyDistance(pos + up * SURFACE_RAY_BIAS, sunDir);')
    + source.slice(optical.end) + helper;
}
