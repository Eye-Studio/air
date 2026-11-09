// Linear, premultiplied billboard radiance/coverage; no textures or pixel loops.
export function createRocketPlumeWGSL({metricDepth=false,litSmoke=false}={}) {
  if(typeof metricDepth!=='boolean')throw TypeError('Rocket plume metricDepth');
  if(typeof litSmoke!=='boolean')throw TypeError('Rocket plume litSmoke');
  return /* wgsl */ `
struct Camera {
  viewProjection: mat4x4f,
  right: vec4f,
  up: vec4f,
}
@group(0) @binding(0) var<uniform> camera: Camera;
${metricDepth?'@group(0) @binding(1) var sceneHit: texture_2d<f32>;':''}
struct Billboard {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) colorOpacity: vec4f,
  @location(2) @interpolate(flat) kind: f32,
  ${metricDepth?'@location(3) eyePosition: vec3f,':''}
}
@vertex fn plumeVertex(@builtin(vertex_index) vertex: u32,
  @location(0) positionRadius: vec4f,
  @location(1) colorOpacity: vec4f,
  @location(2) kind: f32) -> Billboard {
  let corners = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1),
    vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let uv = corners[vertex];
  let world = positionRadius.xyz + positionRadius.w *
    (camera.right.xyz * uv.x + camera.up.xyz * uv.y);
  var out: Billboard;
  out.position = camera.viewProjection * vec4f(world, 1);
  out.uv = uv;
  out.colorOpacity = colorOpacity;
  out.kind = kind;
  ${metricDepth?'out.eyePosition = world;':''}
  return out;
}
@fragment fn plumeFragment(in: Billboard) -> @location(0) vec4f {
  ${metricDepth?`let depth = textureLoad(sceneHit, vec2i(in.position.xy), 0).w;
  if(depth > 0.0 && length(in.eyePosition) > depth + 0.003){discard;}`:''}
  let r2 = dot(in.uv, in.uv);
  let edge = 1.0 - smoothstep(0.55, 1.0, r2);
  let lobes = 0.82 + 0.18 * sin(in.uv.x * 9.0 + sin(in.uv.y * 7.0));
  let smoke = edge * lobes;
  let flameR2 = dot(in.uv * vec2f(1.6, 1.0), in.uv * vec2f(1.6, 1.0));
  let flame = (1.0 - smoothstep(0.0, 1.0, flameR2)) * edge;
  ${litSmoke?`let tau = -log(max(1.0 - in.colorOpacity.a, 0.0001));
  let chord = sqrt(max(1.0 - r2, 0.0));
  let smokeCoverage = 1.0 - exp(-tau * chord * lobes);
  let coverage = select(flame * in.colorOpacity.a, smokeCoverage, in.kind > 0.5);`
  :'let coverage = select(flame, smoke, in.kind > 0.5) * in.colorOpacity.a;'}
  return vec4f(in.colorOpacity.rgb * coverage, coverage);
}
`;
}
export const ROCKET_PLUME_WGSL = createRocketPlumeWGSL();
