// Shared, binding-free point-field kernel. The host validates descriptors before upload.
export const POINT_HEIGHT_FIELD_WGSL = /* wgsl */ `
struct PointHeightFrame {
  anchor: vec4f,
  east: vec4f,
  north: vec4f,
  up: vec4f,
  grid: vec4f,
  projection: vec4f,
  gradient: vec4f,
  contract: vec4f,
}

fn pointHeightCoordinate(frame: PointHeightFrame, position: vec3f) -> vec2f {
  let q = position - frame.anchor.xyz;
  let x = dot(q, frame.east.xyz);
  let y = dot(q, frame.north.xyz);
  let z = frame.anchor.w + dot(q, frame.up.xyz);
  let s = frame.projection.x;
  let c = frame.projection.y;
  let h = c * z - s * y;
  if (h <= 0.0) { return vec2f(-1e20); }
  // Stable form of sqrt(h*h+x*x)-h, not a subtraction of absolute angles.
  let correction = x * x / (sqrt(h * h + x * x) + h);
  return frame.grid.xy + vec2f(atan2(x, h), atan2(y - s * correction, z + c * correction)) * frame.grid.zw;
}

fn pointHeightSample(values: ptr<storage, array<f32>, read>, offset: u32,
  frame: PointHeightFrame, coordinate: vec2f) -> vec2f {
  let size = vec2u(u32(frame.east.w), u32(frame.north.w));
  if (any(size < vec2u(3u)) || any(size > vec2u(1025u))) { return vec2f(0.0); }
  let count = size.x * size.y;
  let available = arrayLength(values);
  if (offset > available || count > available - offset) { return vec2f(0.0); }
  let last = vec2f(size - vec2u(1u));
  if (any(coordinate < vec2f(0.0)) || any(coordinate > last)) { return vec2f(0.0); }
  let a = vec2u(floor(coordinate));
  let b = min(a + vec2u(1u), size - vec2u(1u));
  let f = fract(coordinate);
  let rowA = mix((*values)[offset + a.y * size.x + a.x], (*values)[offset + a.y * size.x + b.x], f.x);
  let rowB = mix((*values)[offset + b.y * size.x + a.x], (*values)[offset + b.y * size.x + b.x], f.x);
  let edge = min(coordinate, last - coordinate);
  let weight = smoothstep(vec2f(0.0), vec2f(frame.up.w), edge);
  return vec2f(mix(rowA, rowB, f.y), weight.x * weight.y);
}
`;
