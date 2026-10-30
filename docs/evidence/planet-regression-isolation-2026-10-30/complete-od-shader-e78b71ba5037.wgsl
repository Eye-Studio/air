
struct OpticalDepthModel { params: vec4f }

fn odHorizon(model: OpticalDepthModel, h: f32) -> f32 {
  let R = model.params.x;
  return -sqrt(max(h * (2.0 * R + h), 0.0)) / (R + h);
}

fn odDistanceToTop(model: OpticalDepthModel, h: f32, mu: f32) -> f32 {
  let R = model.params.x;
  let H = model.params.y;
  let b = (R + h) * mu;
  let c = (H - h) * (2.0 * R + H + h);
  let root = sqrt(max(b * b + c, 0.0));
  if (b >= 0.0) {
    if (c <= 0.0) { return 0.0; }
    return c / (root + b);
  }
  return root - b;
}

fn odDistanceLimits(model: OpticalDepthModel, h: f32) -> vec2f {
  let R = model.params.x;
  let H = model.params.y;
  let rho = sqrt(max(h * (2.0 * R + h), 0.0));
  let topRho = sqrt(H * (2.0 * R + H));
  // (rho+topRho)-(H-h), rationalized for thin shells and small bodies.
  let span = rho + h + (2.0 * R * H) / (topRho + H);
  return vec2f(H - h, span);
}

fn odExteriorCoordinate(model: OpticalDepthModel, h: f32, mu: f32) -> vec2f {
  let limits = odDistanceLimits(model, h);
  let distance = odDistanceToTop(model, h, mu);
  let t = clamp((distance - limits.x) / limits.y, 0.0, 1.0);
  // Rationalized 1-sqrt(1-t) retains short paths at the top boundary.
  return vec2f(t / (1.0 + sqrt(max(1.0 - t, 0.0))), sqrt(h / model.params.y));
}

@group(0) @binding(0) var<uniform> odModel: OpticalDepthModel;
@group(0) @binding(1) var odOutput: texture_storage_2d<r32float, write>;

fn odExteriorIntegral(model: OpticalDepthModel, h: f32, mu: f32) -> f32 {
  let R = model.params.x;
  let H = model.params.y;
  let r = R + h;
  let b = r * mu;
  let rayLength = odDistanceToTop(model, h, mu);
  let count = u32(model.params.w);
  let step = rayLength / f32(count);
  var depth = 0.0;
  for (var i = 0u; i < count; i++) {
    let s = (f32(i) + 0.5) * step;
    let radial = r + s * mu;
    let tangent2 = s * s * max((1.0 - mu) * (1.0 + mu), 0.0);
    let sampleRadius = sqrt(max(radial * radial + tangent2, 0.0));
    let altitude = (h * (2.0 * R + h) + s * (2.0 * b + s)) / (sampleRadius + R);
    depth += exp(-max(altitude, 0.0) / model.params.z) * step;
  }
  return depth;
}

@compute @workgroup_size(8, 8)
fn opticalDepthProduce(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(odOutput);
  if (any(id.xy >= dims)) { return; }
  let uv = vec2f(id.xy) / vec2f(dims - vec2u(1u));
  let h = odModel.params.y * uv.y * uv.y;
  let horizon = odHorizon(odModel, h);
  let limits = odDistanceLimits(odModel, h);
  let distance = limits.x + uv.x * (2.0 - uv.x) * limits.y;
  let R = odModel.params.x;
  let H = odModel.params.y;
  let c = (H - h) * (2.0 * R + H + h);
  var mu = 1.0;
  if (distance > 0.0) { mu = (c - distance * distance) / (2.0 * (R + h) * distance); }
  mu = clamp(mu, horizon, 1.0);
  let depth = odExteriorIntegral(odModel, h, mu);
  textureStore(odOutput, vec2i(id.xy), vec4f(depth, 0.0, 0.0, 0.0));
}
