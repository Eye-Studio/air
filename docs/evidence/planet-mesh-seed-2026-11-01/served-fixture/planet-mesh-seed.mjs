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
