(function () {
  function createRayDofAreaGatherWGSL() {
    const ray = window.EngineShaderChunks?.webgpuRay;
    if (typeof ray?.createRayDofDiscGatherWGSL !== 'function') throw Error('Shared disc gather required');
    let source = ray.createRayDofDiscGatherWGSL();
    const replace = (before, after) => {
      if (!source.includes(before) || source.indexOf(before) !== source.lastIndexOf(before)) throw Error('Disc generator seam changed');
      source = source.replace(before, after);
    };
    const count = source.match(/const DISC_COUNTS = array<u32, 257>\([^;]+;/)?.[0];
    if (!count) throw Error('Disc normalization seam missing');
    replace(count, `
fn areaQuarter(xRaw: f32, yRaw: f32, radius: f32) -> f32 {
  let x = min(abs(xRaw), radius);
  let y = min(abs(yRaw), radius);
  let squared = radius * radius;
  if (x * x + y * y <= squared) { return x * y; }
  let split = sqrt(max(squared - y * y, 0.0));
  let integralX = 0.5 * (x * sqrt(max(squared - x * x, 0.0)) + squared * asin(clamp(x / radius, 0.0, 1.0)));
  let integralSplit = 0.5 * (split * y + squared * asin(clamp(split / radius, 0.0, 1.0)));
  return split * y + integralX - integralSplit;
}
fn areaPrimitive(x: f32, y: f32, radius: f32) -> f32 {
  return sign(x) * sign(y) * areaQuarter(x, y, radius);
}
fn areaDiscWeight(offset: vec2f, fullRadius: f32) -> f32 {
  let radius = max(fullRadius * 0.5, 0.0001);
  let squared = radius * radius;
  let q = abs(offset);
  let closest = max(q - vec2f(0.5), vec2f(0.0));
  if (dot(closest, closest) >= squared) { return 0.0; }
  if (radius <= 0.5 && all(q == vec2f(0.0))) { return 1.0; }
  let inverseArea = 1.0 / (3.141592653589793 * squared);
  let furthest = q + vec2f(0.5);
  if (dot(furthest, furthest) <= squared) { return inverseArea; }
  let lower = offset - vec2f(0.5);
  let upper = offset + vec2f(0.5);
  let area = areaPrimitive(upper.x, upper.y, radius) - areaPrimitive(lower.x, upper.y, radius)
    - areaPrimitive(upper.x, lower.y, radius) + areaPrimitive(lower.x, lower.y, radius);
  return clamp(area, 0.0, 1.0) * inverseArea;
}`);
    replace('let reach = i32(ceil(max(maximum.x, maximum.y) * 0.5));',
      'let reach = i32(ceil(max(maximum.x, maximum.y) * 0.5 + 0.5));');
    replace('if (f32(distanceSquared) > max(maximum.x * maximum.x, maximum.y * maximum.y) * 0.25) { continue; }',
      `let closest = max(abs(vec2f(f32(x), f32(y))) - vec2f(0.5), vec2f(0.0));
      if (dot(closest, closest) >= max(maximum.x * maximum.x, maximum.y * maximum.y) * 0.25) { continue; }`);
    replace('let squared = vec2u(floor(radii * radii * 0.25));', 'let offset = vec2f(f32(x), f32(y));');
    replace(`if (radii.x >= 0.5 && distanceSquared <= squared.x) {
        nearLayer += textureLoad(nearIn, p, 0) / f32(DISC_COUNTS[squared.x]);
      }`, `if (radii.x >= 0.5) {
        nearLayer += textureLoad(nearIn, p, 0) * areaDiscWeight(offset, radii.x);
      }`);
    replace(`if (radii.y >= 0.5 && distanceSquared <= squared.y) {
        farLayer += textureLoad(farIn, p, 0) / f32(DISC_COUNTS[squared.y]);
      }`, `if (radii.y >= 0.5) {
        farLayer += textureLoad(farIn, p, 0) * areaDiscWeight(offset, radii.y);
      }`);
    replace('      let distanceSquared = u32(x * x + y * y);\n', '');
    return source;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayDofAreaGatherWGSL });
})();
