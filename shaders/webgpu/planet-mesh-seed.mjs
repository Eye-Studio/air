// Geometry seed only. Unwritten pixels are UNKNOWN, never a certified sky miss.
export const PLANET_MESH_SEED_WGSL = `
struct Frame {
  offset: vec4f,
  right: vec4f,
  up: vec4f,
  forward: vec4f,
  projection: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) relative: vec3f,
};
@vertex fn vsMain(@location(0) local: vec3f) -> Surface {
  let relative = local + frame.offset.xyz;
  let z = dot(relative, frame.forward.xyz);
  let scale = frame.forward.w;
  let width = frame.projection.x;
  let height = frame.projection.y;
  var out: Surface;
  // Air primary rays span +/-0.5, not +/-1, in view-height-normalized UV.
  out.clip = vec4f(2.0 * dot(relative, frame.right.xyz) / (scale * width / height)
      - 2.0 * frame.right.w * z / width,
    2.0 * dot(relative, frame.up.xyz) / scale + 2.0 * frame.up.w * z / height,
    frame.projection.z, z);
  out.relative = relative;
  return out;
}
@fragment fn fsMain(input: Surface) -> @location(0) vec4f {
  let normal = normalize(cross(dpdy(input.relative), dpdx(input.relative)));
  return vec4f(normal, length(input.relative));
}
`;

export function createPlanetMeshSeedWGSL({ bodySplit = false } = {}) {
  if (typeof bodySplit !== 'boolean') throw TypeError('Planet seed bodySplit flag');
  if (!bodySplit) return PLANET_MESH_SEED_WGSL;
  let source = PLANET_MESH_SEED_WGSL;
  for (const [before, after] of [
    ['  projection: vec4f,', '  projection: vec4f,\n  cameraLow: vec4f,'],
    ['@vertex fn vsMain(@location(0) local: vec3f)', '@vertex fn vsMain(@location(0) high: vec3f, @location(1) low: vec3f)'],
    ['  let relative = local + frame.offset.xyz;', '  let relative = (high - frame.offset.xyz) + (low - frame.cameraLow.xyz);'],
    ['  return vec4f(normal, length(input.relative));', `  let viewportOrigin = vec2f(frame.projection.w, frame.cameraLow.w);
  let uv = (input.clip.xy - viewportOrigin - frame.projection.xy * 0.5 + vec2f(frame.right.w, frame.up.w)) / frame.projection.y;
  let viewRay = vec3f(uv.x * frame.forward.w, -uv.y * frame.forward.w, 1.0);
  let viewDepth = frame.projection.z / input.clip.z;
  return vec4f(normal, viewDepth * length(viewRay));`],
  ]) {
    if (source.split(before).length !== 2) throw Error('Planet seed split source anchor');
    source = source.replace(before, after);
  }
  return source;
}
