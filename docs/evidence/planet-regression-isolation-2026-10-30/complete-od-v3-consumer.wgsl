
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
@group(0) @binding(1) var odTexture: texture_2d<f32>;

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

@group(0) @binding(2) var<storage,read> odQueries: array<vec2f>;
@group(0) @binding(3) var<storage,read_write> odResults: array<vec4f>;
@compute @workgroup_size(64)
fn opticalDepthQuery(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&odQueries)) { return; }
  let q = odQueries[id.x];
  let depth = odCompleteDepth(odModel, q.x, q.y);
  odResults[id.x] = vec4f(depth, exp(-depth * vec3f(10.802e-6, 18.558e-6, 38.100e-6)));
}
