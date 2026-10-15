// Conservative derivative bound prevents stepping over a surface crossing.
// Taylor curvature bounds accelerate grazing rays without stepping over a root.
fn intersectWaterSurface(ro: vec3f, rd: vec3f) -> vec4f {
  if (!waterEnabled()) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let radius = waterSurface[4];
  let minT = waterSurfaceRayMinT();
  var radial = vec2f(-1.0e20, 1.0e20);
  let a = dot(d.xz, d.xz);
  let c = dot(o.xz, o.xz) - radius * radius;
  if (a < 1.0e-12) {
    if (c > 0.0) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
  } else {
    let b = dot(o.xz, d.xz);
    let discriminant = b * b - a * c;
    if (discriminant < 0.0) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
    let root = sqrt(discriminant);
    let q = -b - select(-root, root, b >= 0.0);
    if (abs(q) < 1.0e-12) { radial = vec2f(-b / a); }
    else { radial = vec2f(min(q / a, c / q), max(q / a, c / q)); }
  }
  if (waterWaveEnergy() == 0.0) {
    if (abs(d.y) < 1.0e-8) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
    let flatT = (waterSurface[3] - o.y) / d.y;
    if (flatT > minT && flatT >= radial.x && flatT <= radial.y) {
      return vec4f(flatT, waterUp());
    }
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let amplitudeBound = 0.5449999999999999 * waterWaveEnergy();
  let x = waterSlab(o.x, d.x, -radius, radius);
  let y = waterSlab(o.y, d.y, waterSurface[3] - amplitudeBound - 0.001,
    waterSurface[3] + amplitudeBound + 0.001);
  let z = waterSlab(o.z, d.z, -radius, radius);
  var t = max(minT, max(radial.x, max(x.x, max(y.x, z.x))));
  let end = min(radial.y, min(x.y, min(y.y, z.y)));
  let slopeBound = 0.15326484160013062 * waterWaveEnergy();
  let derivativeBound = max(abs(d.y) + slopeBound * length(d.xz), 1.0e-6);
  let curvatureBound = 0.11831440051428345
    * waterWaveEnergy() * dot(d.xz, d.xz);
  let iterationLimit = waterSurfaceIterationLimit();
  for (var iteration = 0u; iteration < iterationLimit; iteration++) {
    if (t > end) { break; }
    let p = o + t * d;
    let wave = waterWaveSample(p.xz);
    let residual = p.y - waterSurface[3] - wave.x;
    let derivative = d.y - dot(wave.yz, d.xz);
    if (abs(derivative) > 1.0e-5 && abs(residual / derivative) < 0.03) {
      let refinedT = t - residual / derivative;
      let refined = waterWaveSample((o + refinedT * d).xz);
      let refinedResidual = o.y + refinedT * d.y - waterSurface[3] - refined.x;
      let refinedDerivative = d.y - dot(refined.yz, d.xz);
      // Candidate must stay strictly ahead of the origin (no behind-ray hits).
      if (refinedT > minT && refinedT >= t - 0.001 && refinedT <= end
        && abs(refinedResidual) / max(abs(refinedDerivative), 1.0e-5) < 0.0005) {
        let n = normalize(waterUp() - refined.y * waterEast() - refined.z * waterSouth());
        return vec4f(refinedT, n);
      }
    }
    let linearStep = abs(residual) / derivativeBound;
    let taylorStep = 2.0 * abs(residual)
      / max(abs(derivative) + sqrt(derivative * derivative + 2.0 * curvatureBound * abs(residual)), 1.0e-8);
    t += max(0.0001, max(linearStep, taylorStep) * 0.9);
  }
  return vec4f(-1.0, 0.0, 0.0, 0.0);
}
