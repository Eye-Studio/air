fn orbitalTubeHoopGlow(hitWorld: vec3f, camPos: vec3f, nor: vec3f) -> vec3f {
  let p = orbitalLocalPoint(hitWorld);
  let arc = u.orbitalDetail.x + atan2(p.z, orbitalRingMajorRadius() + p.x) * orbitalRingMajorRadius();
  let viewDist = length(hitWorld - camPos);
  let pixelAngle = tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);
  let sigma = max(ORBITAL_HOOP_WIDTH * 0.18, min(viewDist * pixelAngle * 0.75, 14.0));
  let arcDist = hoopArcDistance(arc);
  let rib = exp(-(arcDist * arcDist) / max(sigma * sigma, 1e-5));
  let grazingCos = clamp(1.0 - abs(dot(normalize(camPos - hitWorld), nor)), 0.0, 1.0);
  let grazing = 0.55 + 0.45 * grazingCos * grazingCos;
  // Nearby ribs have real geometry. Use this filtered marking only beyond it.
  let distant = smoothstep(220.0, 300.0, abs(arc - u.orbitalDetail.x));
  return vec3f(0.42, 0.55, 0.68) * rib * grazing * 0.34 * distant;
}
