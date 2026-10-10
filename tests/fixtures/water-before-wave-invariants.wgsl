
fn waterEnabled() -> bool { return waterSurface[0] == 1.0 && waterSurface[1] > 0.5; }
fn waterOrigin() -> vec3f { return vec3f(waterSurface[8], waterSurface[9], waterSurface[10]); }
fn waterEast() -> vec3f { return vec3f(waterSurface[12], waterSurface[13], waterSurface[14]); }
fn waterUp() -> vec3f { return vec3f(waterSurface[16], waterSurface[17], waterSurface[18]); }
fn waterSouth() -> vec3f { return vec3f(waterSurface[20], waterSurface[21], waterSurface[22]); }
fn waterLocal(p: vec3f) -> vec3f {
  let d = p - waterOrigin();
  return vec3f(dot(d, waterEast()), dot(d, waterUp()), dot(d, waterSouth()));
}
fn waterLocalDirection(d: vec3f) -> vec3f {
  return vec3f(dot(d, waterEast()), dot(d, waterUp()), dot(d, waterSouth()));
}
fn waterWaveEnergy() -> f32 {
  return (0.2 + 1.8 * waterSurface[7]) * min(waterSurface[30] / 4.0, 3.0);
}
fn waterWaveCurvatureBound() -> f32 {
  return 0.11831440051428345 * waterWaveEnergy();
}
// height and analytical X/Z derivatives, all in the local-meter frame.
fn waterWaveSample(xz: vec2f) -> vec3f {
  let windAngle = atan2(waterSurface[29], waterSurface[28]);
  let energy = waterWaveEnergy();
  if (energy == 0.0) { return vec3f(0.0); }
  var sample = vec3f(0.0);

  {
    let k = 1.5707963267948966;
    let direction = windAngle + -0.6;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 3.9254951236573885;
    let phase = k * dot(axis, xz) - omega * uTime() + 0.7;
    let amplitude = 0.035 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  {
    let k = 0.5235987755982988;
    let direction = windAngle + 0.35;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 2.2663777626972084;
    let phase = k * dot(axis, xz) - omega * uTime() + 2.1;
    let amplitude = 0.09 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  {
    let k = 0.17951958020513104;
    let direction = windAngle + -0.2;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 1.3093236519988272;
    let phase = k * dot(axis, xz) - omega * uTime() + 4.2;
    let amplitude = 0.18 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  {
    let k = 0.07853981633974483;
    let direction = windAngle + 0.05;
    let axis = vec2f(cos(direction), sin(direction));
    let omega = 0.7532239590722924;
    let phase = k * dot(axis, xz) - omega * uTime() + 1.3;
    let amplitude = 0.24 * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }
  return sample;
}
fn waterContains(p: vec3f) -> bool {
  if (!waterEnabled()) { return false; }
  let local = waterLocal(p);
  return length(local.xz) < waterSurface[4]
    && local.y < waterSurface[3] + waterWaveSample(local.xz).x;
}
fn waterAttenuation(distance: f32) -> vec3f {
  return exp(-vec3f(waterSurface[24], waterSurface[25], waterSurface[26]) * max(distance, 0.0));
}
// Pro raster characters replace transport radiance after the direct/effect passes.
// Their camera leg is still unattenuated; ordinary scene pixels already own it.
fn attenuateLateRasterCharacter(ro: vec3f, distance: f32, isCharacter: f32, color: vec3f) -> vec3f {
  if (isCharacter > 0.5 && distance > 0.0 && waterContains(ro)) {
    return color * waterAttenuation(distance);
  }
  return color;
}
fn waterSlab(o: f32, d: f32, lo: f32, hi: f32) -> vec2f {
  if (abs(d) < 1.0e-8) {
    if (o < lo || o > hi) { return vec2f(1.0, -1.0); }
    return vec2f(-1.0e20, 1.0e20);
  }
  let a = (lo - o) / d;
  let b = (hi - o) / d;
  return vec2f(min(a, b), max(a, b));
}
// Positive ray floor for interface hits. Rejects behind-origin roots while
// accepting millimeter camera crossings that the old 2mm gate missed.
fn waterSurfaceRayMinT() -> f32 { return 1.0e-5; }
fn waterSurfaceIterationLimit() -> u32 {
  // Slot31 was reserved in initial v1 packets; zero keeps their128step behavior.
  // A storage-supplied bound avoids baking a constant trip count into the shader.
  return u32(clamp(waterSurface[31], 128.0, 256.0));
}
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
