// Shared smooth-medium kernel. Visibility belongs to the caller's actual world
// geometry; this module never substitutes an ideal-sphere shadow for terrain.
export const OPTICAL_DEPTH_MODEL_VERSION = 3;

const MODEL = `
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
`;

const PRODUCER = `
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
`;

const CONSUMER = `
// Compensated pairs improve measured near-tangent discriminants without f64
// or an assumed fused fma. WGSL reassociation/FTZ still requires adapter tests;
// these are not a portable exact-arithmetic certificate.
fn odPairSum(a: f32, b: f32) -> vec2f {
  let hi = a + b;
  let v = hi - a;
  let lo = (a - (hi - v)) + (b - v);
  return vec2f(hi, lo);
}

fn odPairProduct(a: f32, b: f32) -> vec2f {
  let hi = a * b;
  let ah = bitcast<f32>(bitcast<u32>(a) & 0xfffff000u);
  let bh = bitcast<f32>(bitcast<u32>(b) & 0xfffff000u);
  let al = a - ah;
  let bl = b - bh;
  let lo = ((ah * bh - hi) + ah * bl + al * bh) + al * bl;
  return vec2f(hi, lo);
}

fn odPairAdd(a: vec2f, b: vec2f) -> vec2f {
  let sum = odPairSum(a.x, b.x);
  return odPairSum(sum.x, sum.y + a.y + b.y);
}

fn odPairMultiply(a: vec2f, b: vec2f) -> vec2f {
  let product = odPairProduct(a.x, b.x);
  return odPairSum(product.x, product.y + a.x * b.y + a.y * b.x + a.y * b.y);
}

fn odTopDiscriminant(model: OpticalDepthModel, h: f32, mu: f32) -> f32 {
  let R = model.params.x;
  let H = model.params.y;
  let radius = odPairSum(R, h);
  let b = odPairMultiply(radius, vec2f(mu, 0.0));
  let delta = odPairSum(h, -H);
  let diameter = odPairAdd(vec2f(2.0 * R, 0.0), odPairSum(h, H));
  let c = odPairMultiply(delta, diameter);
  let discriminant = odPairAdd(odPairMultiply(b, b), -c);
  return discriminant.x + discriminant.y;
}

fn odExteriorLookup(model: OpticalDepthModel, h: f32, mu: f32) -> f32 {
  let dims = textureDimensions(odTexture);
  let p = odExteriorCoordinate(model, h, mu) * vec2f(dims - vec2u(1u));
  let lo = vec2u(floor(p));
  let hi = min(lo + vec2u(1u), dims - vec2u(1u));
  let f = fract(p);
  let a = mix(textureLoad(odTexture, vec2i(lo), 0).x,
    textureLoad(odTexture, vec2i(vec2u(hi.x, lo.y)), 0).x, f.x);
  let b = mix(textureLoad(odTexture, vec2i(vec2u(lo.x, hi.y)), 0).x,
    textureLoad(odTexture, vec2i(hi), 0).x, f.x);
  return mix(a, b, f.y);
}

// Optical metres for the complete finite-shell density exp(-max(h,0)/S).
// No smooth integral or canonical fallback loop exists in this consumer.
fn odCompleteDepth(model: OpticalDepthModel, altitude: f32, cosine: f32) -> f32 {
  let R = model.params.x;
  let H = model.params.y;
  var h = altitude;
  var mu = clamp(cosine, -1.0, 1.0);
  if (h > H) {
    if (mu >= 0.0) { return 0.0; }
    let top = R + H;
    if (R + h <= 2.0 * top) {
      // Near the boundary, preserve h-H instead of subtracting squared radii.
      let discriminant = odTopDiscriminant(model, h, mu);
      if (discriminant <= 0.0) { return 0.0; }
      mu = -sqrt(discriminant) / top;
    } else {
      let impact = (R + h) * sqrt(max((1.0 - mu) * (1.0 + mu), 0.0));
      if (impact >= top) { return 0.0; }
      mu = -sqrt(max((top - impact) * (top + impact), 0.0)) / top;
    }
    h = H;
  }
  let r = R + h;
  let b = r * mu;
  let c = h * (2.0 * R + h);
  if (h < 0.0) {
    let root = sqrt(max(b * b - c, 0.0));
    var inside = root - b;
    if (b >= 0.0) { inside = -c / (root + b); }
    return max(inside, 0.0) + odExteriorLookup(model, 0.0, clamp(root / R, 0.0, 1.0));
  }
  let discriminant = b * b - c;
  if (mu < 0.0 && discriminant >= 0.0) {
    let root = sqrt(max(discriminant, 0.0));
    let surfaceMu = clamp(root / R, 0.0, 1.0);
    // Reverse tail removes the exterior section behind the query origin;
    // density is exactly one over the intervening chord inside radius R.
    return max(2.0 * odExteriorLookup(model, 0.0, surfaceMu) + 2.0 * root
      - odExteriorLookup(model, h, -mu), 0.0);
  }
  return odExteriorLookup(model, h, mu);
}
`;

export function createOpticalDepthProducerWGSL() { return MODEL + PRODUCER; }
export function createOpticalDepthConsumerWGSL({ group = 0, modelBinding = 0, textureBinding = 1 } = {}) {
  if (!Number.isInteger(group) || group < 0 || group > 3
    || !Number.isInteger(modelBinding) || modelBinding < 0 || modelBinding > 31
    || !Number.isInteger(textureBinding) || textureBinding < 0 || textureBinding > 31
    || modelBinding === textureBinding) throw TypeError('Distinct bounded optical-depth bindings required');
  return MODEL + `
@group(${group}) @binding(${modelBinding}) var<uniform> odModel: OpticalDepthModel;
@group(${group}) @binding(${textureBinding}) var odTexture: texture_2d<f32>;
` + CONSUMER;
}
