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
  function createRayWaterWGSL(options = {}) {
    if(!options||typeof options!=='object'||Array.isArray(options)
      ||Object.keys(options).some(key=>key!=='enabled')
      ||options.enabled!==undefined&&typeof options.enabled!=='boolean')throw TypeError('Water source enabled must be boolean');
    const wgslFloat = value => Number.isInteger(value) ? `${value}.0` : String(value);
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
    const source = `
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
// height and analytical X/Z derivatives, all in the local-meter frame.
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
// Checked root query: HIT/MISS/EXHAUSTED/INVALID. Exhaustion is not a miss.
fn waterRootDistanceTolerance() -> f32 { return 0.0005; }
const WATER_SURFACE_HIT: u32 = 1u;
const WATER_SURFACE_MISS: u32 = 2u;
const WATER_SURFACE_EXHAUSTED: u32 = 3u;
const WATER_SURFACE_INVALID: u32 = 4u;
struct WaterSurfaceQuery {
  status: u32,
  hit: vec4f,
  unresolved: vec2f,
}
fn waterSurfaceFinite(v: f32) -> bool {
  return v == v && abs(v) <= bitcast<f32>(0x7f7fffffu);
}
fn waterSurfaceFinite3(v: vec3f) -> bool {
  return all(v == v) && all(abs(v) <= vec3f(bitcast<f32>(0x7f7fffffu)));
}
fn waterSurfaceQueryHit(hit: vec4f) -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_HIT, hit, vec2f(0.0));
}
fn waterSurfaceQueryMiss() -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_MISS, vec4f(-1.0, 0.0, 0.0, 0.0), vec2f(0.0));
}
fn waterSurfaceQueryExhausted(lo: f32, hi: f32) -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_EXHAUSTED, vec4f(-1.0, 0.0, 0.0, 0.0), vec2f(lo, hi));
}
fn waterSurfaceQueryInvalid() -> WaterSurfaceQuery {
  return WaterSurfaceQuery(WATER_SURFACE_INVALID, vec4f(-1.0, 0.0, 0.0, 0.0), vec2f(0.0));
}
// Conservative derivative bound prevents stepping over a surface crossing.
// Taylor curvature bounds accelerate grazing rays without stepping over a root.
fn queryWaterSurface(ro: vec3f, rd: vec3f) -> WaterSurfaceQuery {
  if (!waterSurfaceFinite3(ro) || !waterSurfaceFinite3(rd)) {
    return waterSurfaceQueryInvalid();
  }
  if (!waterEnabled()) { return waterSurfaceQueryMiss(); }
  if (!waterSurfaceFinite(waterSurface[7]) || !waterSurfaceFinite(waterSurface[30])
    || !waterSurfaceFinite(waterSurface[28]) || !waterSurfaceFinite(waterSurface[29])
    || !waterSurfaceFinite(uTime())) { return waterSurfaceQueryInvalid(); }
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let radius = waterSurface[4];
  let base = waterSurface[3];
  if (!waterSurfaceFinite(radius) || radius <= 0.0 || !waterSurfaceFinite(base)
    || !waterSurfaceFinite3(o) || !waterSurfaceFinite3(d) || dot(d, d) < 1.0e-12) {
    return waterSurfaceQueryInvalid();
  }
  let minT = waterSurfaceRayMinT();
  var radial = vec2f(-1.0e20, 1.0e20);
  let a = dot(d.xz, d.xz);
  let c = dot(o.xz, o.xz) - radius * radius;
  if (!waterSurfaceFinite(a) || !waterSurfaceFinite(c)) { return waterSurfaceQueryInvalid(); }
  if (a < 1.0e-12) {
    if (c > 0.0) { return waterSurfaceQueryMiss(); }
  } else {
    let b = dot(o.xz, d.xz);
    let discriminant = b * b - a * c;
    if (!waterSurfaceFinite(discriminant)) { return waterSurfaceQueryInvalid(); }
    if (discriminant < 0.0) { return waterSurfaceQueryMiss(); }
    let root = sqrt(discriminant);
    let q = -b - select(-root, root, b >= 0.0);
    if (abs(q) < 1.0e-12) { radial = vec2f(-b / a); }
    else { radial = vec2f(min(q / a, c / q), max(q / a, c / q)); }
  }
  if (!waterSurfaceFinite(radial.x) || !waterSurfaceFinite(radial.y)) {
    return waterSurfaceQueryInvalid();
  }
  if (waterWaveEnergy() == 0.0) {
    if (abs(d.y) < 1.0e-8) { return waterSurfaceQueryMiss(); }
    let flatT = (base - o.y) / d.y;
    if (!waterSurfaceFinite(flatT)) { return waterSurfaceQueryInvalid(); }
    if (flatT > minT && flatT >= radial.x && flatT <= radial.y) {
      return waterSurfaceQueryHit(vec4f(flatT, waterUp()));
    }
    return waterSurfaceQueryMiss();
  }
  let amplitudeBound = ${model.BAND_AMPLITUDE_SUM} * waterWaveEnergy();
  if (!waterSurfaceFinite(amplitudeBound) || amplitudeBound < 0.0) { return waterSurfaceQueryInvalid(); }
  let x = waterSlab(o.x, d.x, -radius, radius);
  let y = waterSlab(o.y, d.y, base - amplitudeBound - 0.001,
    base + amplitudeBound + 0.001);
  let z = waterSlab(o.z, d.z, -radius, radius);
  var t = max(minT, max(radial.x, max(x.x, max(y.x, z.x))));
  let end = min(radial.y, min(x.y, min(y.y, z.y)));
  let unresolvedStart = t;
  if (!waterSurfaceFinite(t) || !waterSurfaceFinite(end)) {
    return waterSurfaceQueryInvalid();
  }
  let slopeBound = ${model.SLOPE_BOUND_COEFF} * waterWaveEnergy();
  let derivativeBound = max(abs(d.y) + slopeBound * length(d.xz), 1.0e-6);
  let curvatureBound = ${model.CURVATURE_BOUND_COEFF}
    * waterWaveEnergy() * dot(d.xz, d.xz);
  let iterationLimit = waterSurfaceIterationLimit();
  if (!waterSurfaceFinite(derivativeBound) || !waterSurfaceFinite(curvatureBound)
    || !waterSurfaceFinite(waterSurface[31])) { return waterSurfaceQueryInvalid(); }
  var pastEnd = false;
  for (var iteration = 0u; iteration < iterationLimit; iteration++) {
    if (t > end) { pastEnd = true; break; }
    let p = o + t * d;
    let wave = waterWaveSample(p.xz);
    if (!waterSurfaceFinite3(wave)) { return waterSurfaceQueryInvalid(); }
    let residual = p.y - base - wave.x;
    let derivative = d.y - dot(wave.yz, d.xz);
    if (abs(derivative) > 1.0e-5 && abs(residual / derivative) < 0.03) {
      let refinedT = t - residual / derivative;
      let refined = waterWaveSample((o + refinedT * d).xz);
      let refinedResidual = o.y + refinedT * d.y - base - refined.x;
      let refinedDerivative = d.y - dot(refined.yz, d.xz);
      // Candidate must stay strictly ahead of the origin (no behind-ray hits).
      if (refinedT > minT && refinedT >= t - 0.001 && refinedT <= end
        && abs(refinedResidual) / max(abs(refinedDerivative), 1.0e-5) < waterRootDistanceTolerance()) {
        let n = normalize(waterUp() - refined.y * waterEast() - refined.z * waterSouth());
        return waterSurfaceQueryHit(vec4f(refinedT, n));
      }
    }
    let linearStep = abs(residual) / derivativeBound;
    let taylorStep = 2.0 * abs(residual)
      / max(abs(derivative) + sqrt(derivative * derivative + 2.0 * curvatureBound * abs(residual)), 1.0e-8);
    t += max(0.0001, max(linearStep, taylorStep) * 0.9);
  }
  if (!waterSurfaceFinite(t)) { return waterSurfaceQueryInvalid(); }
  if (pastEnd || t > end) { return waterSurfaceQueryMiss(); }
  // The old minimum step is not a certified empty-interval proof. Retain the
  // admitted interval rather than advertising unproven prefix progress.
  return waterSurfaceQueryExhausted(unresolvedStart, end);
}
// Compatibility: hit vec4 on HIT, otherwise the historical -1 miss sentinel.
fn intersectWaterSurface(ro: vec3f, rd: vec3f) -> vec4f {
  let q = queryWaterSurface(ro, rd);
  if (q.status == WATER_SURFACE_HIT) { return q.hit; }
  return vec4f(-1.0, 0.0, 0.0, 0.0);
}
`;
    if(options.enabled!==false)return source;
    const selector=window.EngineWgslModuleSelector;
    if(!selector)throw Error('Dry water source requires shared function selector');
    const bodies={
      waterEnabled:'fn waterEnabled() -> bool { return false; }',
      waterContains:'fn waterContains(p: vec3f) -> bool { return false; }',
      queryWaterSurface:'fn queryWaterSurface(ro: vec3f, rd: vec3f) -> WaterSurfaceQuery { if (!waterSurfaceFinite3(ro) || !waterSurfaceFinite3(rd)) { return waterSurfaceQueryInvalid(); } return waterSurfaceQueryMiss(); }',
      intersectWaterSurface:'fn intersectWaterSurface(ro: vec3f, rd: vec3f) -> vec4f { return vec4f(-1.0, 0.0, 0.0, 0.0); }',
    };
    let result=source;
    const edits=Object.entries(bodies).map(([name,text])=>({...selector.functionRange(source,name),text}));
    for(const edit of edits.sort((a,b)=>b.start-a.start))result=result.slice(0,edit.start)+edit.text+result.slice(edit.end);
    return result;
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
