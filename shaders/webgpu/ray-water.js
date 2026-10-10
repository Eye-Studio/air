(function () {
  // Linear directional-wave approximation; not breaking waves or a volume solver.
  const model = window.EngineWaterWaveModel;
  if (!model) {
    throw new Error('EngineWaterWaveModel required before shaders/webgpu/ray-water.js');
  }
  const bands = model.BANDS;
  function sampleWaves({ x, z, time, storm = 0.15, windSpeed = 4, windDirection = { x: 1, z: 0 } }) {
    if (![x, z, time, storm, windSpeed, windDirection.x, windDirection.z].every(Number.isFinite)
      || storm < 0 || storm > 1 || windSpeed < 0 || Math.hypot(windDirection.x, windDirection.z) < 1e-8) {
      throw new RangeError('Water waves require finite local coordinates and valid wind');
    }
    const windAngle = Math.atan2(windDirection.z, windDirection.x);
    const energy = model.waveEnergy(storm, windSpeed);
    let height = 0, dx = 0, dz = 0;
    for (const b of bands) {
      const k = model.bandWaveNumber(b);
      const direction = windAngle + b.angle;
      const omega = model.bandOmega(b);
      const phase = k * (Math.cos(direction) * x + Math.sin(direction) * z) - omega * time + b.phase;
      const amplitude = b.amplitude * energy;
      height += amplitude * Math.sin(phase);
      dx += amplitude * k * Math.cos(phase) * Math.cos(direction);
      dz += amplitude * k * Math.cos(phase) * Math.sin(direction);
    }
    return { height, dx, dz };
  }
  function createRayWaterWGSL() {
    const wgslFloat = value => Number.isInteger(value) ? `${value}.0` : String(value);
    const bandCount = bands.length;
    // Keep one-off samples unchanged: drivers can fold these constants differently.
    const terms = bands.map(b => `
  {
    let k = ${model.bandWaveNumber(b)};
    let direction = windAngle + ${b.angle};
    let axis = vec2f(cos(direction), sin(direction));
    let omega = ${model.bandOmega(b)};
    let phase = k * dot(axis, xz) - omega * uTime() + ${b.phase};
    let amplitude = ${b.amplitude} * energy;
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }`).join('');
    // Per-ray params: wind/energy/axis/amplitude/omega*time once; phase still
    // evaluates as k*dot(axis,xz) - omegaTime + phase (same left-assoc order).
    const prepareBands = bands.map((b, i) => `
  {
    let direction = windAngle + ${b.angle};
    params.axis[${i}] = vec2f(cos(direction), sin(direction));
    params.amplitude[${i}] = ${b.amplitude} * params.energy;
    params.omegaTime[${i}] = ${model.bandOmega(b)} * uTime();
  }`).join('');
    const sampleBands = bands.map((b, i) => `
  {
    let k = ${model.bandWaveNumber(b)};
    let axis = params.axis[${i}];
    let omegaTime = params.omegaTime[${i}];
    let phase = k * dot(axis, xz) - omegaTime + ${b.phase};
    let amplitude = params.amplitude[${i}];
    sample += vec3f(amplitude * sin(phase), amplitude * k * cos(phase) * axis);
  }`).join('');
    return `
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
  return (${wgslFloat(model.ENERGY.base)} + ${wgslFloat(model.ENERGY.stormScale)} * waterSurface[7]) * min(waterSurface[30] / ${wgslFloat(model.ENERGY.referenceWindSpeed)}, ${wgslFloat(model.ENERGY.maxWindFactor)});
}
fn waterWaveCurvatureBound() -> f32 {
  return ${model.CURVATURE_BOUND_COEFF} * waterWaveEnergy();
}
struct WaterWaveParams {
  energy: f32,
  axis: array<vec2f, ${bandCount}>,
  amplitude: array<f32, ${bandCount}>,
  omegaTime: array<f32, ${bandCount}>,
}
fn waterWavePrepareParams() -> WaterWaveParams {
  var params: WaterWaveParams;
  params.energy = waterWaveEnergy();
  if (params.energy == 0.0) { return params; }
  let windAngle = atan2(waterSurface[29], waterSurface[28]);
${prepareBands}
  return params;
}
// height and analytical X/Z derivatives, all in the local-meter frame.
fn waterWaveSamplePrepared(xz: vec2f, params: WaterWaveParams) -> vec3f {
  if (params.energy == 0.0) { return vec3f(0.0); }
  var sample = vec3f(0.0);
${sampleBands}
  return sample;
}
fn waterWaveSample(xz: vec2f) -> vec3f {
  let windAngle = atan2(waterSurface[29], waterSurface[28]);
  let energy = waterWaveEnergy();
  if (energy == 0.0) { return vec3f(0.0); }
  var sample = vec3f(0.0);
${terms}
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
  let amplitudeBound = ${model.BAND_AMPLITUDE_SUM} * waterWaveEnergy();
  let x = waterSlab(o.x, d.x, -radius, radius);
  let y = waterSlab(o.y, d.y, waterSurface[3] - amplitudeBound - 0.001,
    waterSurface[3] + amplitudeBound + 0.001);
  let z = waterSlab(o.z, d.z, -radius, radius);
  var t = max(minT, max(radial.x, max(x.x, max(y.x, z.x))));
  let end = min(radial.y, min(x.y, min(y.y, z.y)));
  let slopeBound = ${model.SLOPE_BOUND_COEFF} * waterWaveEnergy();
  let derivativeBound = max(abs(d.y) + slopeBound * length(d.xz), 1.0e-6);
  let curvatureBound = ${model.CURVATURE_BOUND_COEFF}
    * waterWaveEnergy() * dot(d.xz, d.xz);
  let iterationLimit = waterSurfaceIterationLimit();
  let waveParams = waterWavePrepareParams();
  for (var iteration = 0u; iteration < iterationLimit; iteration++) {
    if (t > end) { break; }
    let p = o + t * d;
    let wave = waterWaveSamplePrepared(p.xz, waveParams);
    let residual = p.y - waterSurface[3] - wave.x;
    let derivative = d.y - dot(wave.yz, d.xz);
    if (abs(derivative) > 1.0e-5 && abs(residual / derivative) < 0.03) {
      let refinedT = t - residual / derivative;
      let refined = waterWaveSamplePrepared((o + refinedT * d).xz, waveParams);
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
`;
  }
  function createRayWaterTransportWGSL() {
    const geometry = window.EngineWaterSecondaryGeometry;
    if (!geometry || typeof geometry.createWaterSecondaryGeometryWGSL !== 'function') {
      throw new Error('EngineWaterSecondaryGeometry.createWaterSecondaryGeometryWGSL required before water transport');
    }
    // Shared geometry owns Fresnel/Snell/TIR secondary expansion; include once here.
    return `${geometry.createWaterSecondaryGeometryWGSL()}
fn waterSecondaryColor(interfacePos: vec3f, rd: vec3f, inWater: bool) -> vec3f {
  // Geometry expands at most two terminal leaves for this primary secondary ray.
  // Shade opaque terminals only; sky only for verified SKY escape; other statuses
  // contribute zero. Accumulated waterPath attenuates even when the terminal is air.
  let expansion = traceWaterSecondaryGeometry(interfacePos, rd, inWater);
  var color = vec3f(0.0);
  for (var leafIndex = 0u; leafIndex < 2u; leafIndex++) {
    let leaf = expansion.leaves[leafIndex];
    var leafColor = vec3f(0.0);
    if (leaf.status == WATER_SEC_OPAQUE) {
      leafColor = shadeHit(leaf.ro, leaf.rd, leaf.hit);
    } else if (leaf.status == WATER_SEC_SKY) {
      leafColor = getSkyColor(leaf.rd);
    }
    leafColor *= waterAttenuation(leaf.waterPath);
    color += leaf.weight * leafColor;
  }
  return color;
}
fn composeWaterColor(ro: vec3f, rd: vec3f, hit: Hit) -> vec4f {
  let exiting = dot(rd, hit.normal) > 0.0;
  let n = select(hit.normal, -hit.normal, exiting);
  let ior = waterSurface[6];
  let eta = select(1.0 / ior, ior, exiting);
  let cosI = clamp(-dot(rd, n), 0.0, 1.0);
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  let pos = ro + rd * hit.t;
  let reflectedDirection = reflect(rd, n);
  var transmittedDirection = reflectedDirection;
  var fresnel = 1.0;
  var rayCount = 1u;
  if (sinT2 < 1.0) {
    let cosT = sqrt(max(0.0, 1.0 - sinT2));
    let ni = select(1.0, ior, exiting);
    let nt = select(ior, 1.0, exiting);
    let rs = (ni * cosI - nt * cosT) / max(ni * cosI + nt * cosT, 1.0e-6);
    let rp = (nt * cosI - ni * cosT) / max(nt * cosI + ni * cosT, 1.0e-6);
    fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
    transmittedDirection = normalize(eta * rd + (eta * cosI - cosT) * n);
    rayCount = 2u;
  }
  // One lighting call site for both physical rays limits duplicated shader IR.
  // The dynamic count retains a single reflected ray under total internal reflection.
  // Primary Fresnel weights stay here; secondary terminal weights live in geometry leaves.
  var color = vec3f(0.0);
  for (var rayIndex = 0u; rayIndex < rayCount; rayIndex++) {
    let transmitted = rayIndex == 1u;
    let direction = select(reflectedDirection, transmittedDirection, transmitted);
    let inWater = select(exiting, !exiting, transmitted);
    let weight = select(fresnel, 1.0 - fresnel, transmitted);
    color += weight * waterSecondaryColor(pos, direction, inWater);
  }
  if (exiting) { color *= waterAttenuation(hit.t); }
  return vec4f(color, hit.t);
}
fn attenuatePrimaryWater(ro: vec3f, hit: Hit, color: vec3f) -> vec3f {
  if (hit.t > 0.0 && hit.isWater < 0.5 && waterContains(ro)) {
    return color * waterAttenuation(hit.t);
  }
  return color;
}
`;
  }
  window.EngineWaterSurfaceReference = { sampleWaves };
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayWaterWGSL, createRayWaterTransportWGSL });
})();
