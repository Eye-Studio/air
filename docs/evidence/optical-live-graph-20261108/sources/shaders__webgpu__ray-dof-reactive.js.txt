(function () {
  const frame = `struct Frame { inputRect: vec4u, params: vec4u, }
@group(0) @binding(0) var<uniform> frame: Frame;
`;
  function createRayDofReactiveSeedWGSL() {
    return frame + `
@group(0) @binding(1) var materialIn: texture_2d<f32>;
@group(0) @binding(2) var motionIn: texture_2d<f32>;
@group(0) @binding(3) var maskOut: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8, 8)
fn dofReactiveSeedMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.z != 0u || any(gid.xy >= frame.inputRect.zw)) { return; }
  let p = frame.inputRect.xy + gid.xy;
  if (any(p >= textureDimensions(materialIn)) || any(p >= textureDimensions(motionIn)) ||
      any(gid.xy >= textureDimensions(maskOut))) { return; }
  let flags = textureLoad(materialIn, vec2i(p), 0).b;
  let motion = textureLoad(motionIn, vec2i(p), 0).zw;
  let finiteFlags = (bitcast<u32>(flags) & 0x7f800000u) != 0x7f800000u;
  let finiteMotion = all((bitcast<vec2u>(motion) & vec2u(0x7f800000u)) != vec2u(0x7f800000u));
  var reactive = !finiteFlags || !finiteMotion || flags < 0.0 || flags > 65504.0;
  if (!reactive) {
    reactive = (u32(flags + 0.01) & 66u) != 0u || dot(motion, motion) > 0.0001;
  }
  textureStore(maskOut, vec2i(gid.xy), vec4f(select(0.0, 1.0, reactive), 0.0, 0.0, 0.0));
}
`;
  }
  function createRayDofReactiveDilateWGSL(axis) {
    if (axis !== 'horizontal' && axis !== 'vertical') throw TypeError('DOF reactive axis must be horizontal or vertical');
    const horizontal = axis === 'horizontal';
    const entry = horizontal ? 'dofReactiveHorizontalMain' : 'dofReactiveVerticalMain';
    const radius = horizontal ? 'frame.params.x' : 'frame.params.y';
    const rowValid = horizontal ? 'group.y < size.y' : 'group.x < size.x';
    const pixel = horizontal ? 'vec2u(group.x * 128u + lane, group.y)' : 'vec2u(group.x, group.y * 128u + lane)';
    const sample = horizontal ? 'vec2i(i32(group.x * 128u + index) - i32(radius), i32(group.y))'
      : 'vec2i(i32(group.x), i32(group.y * 128u + index) - i32(radius))';
    return frame + `
@group(0) @binding(1) var maskIn: texture_2d<f32>;
@group(0) @binding(2) var maskOut: texture_storage_2d<rgba8unorm, write>;
var<workgroup> reactiveTile: array<u32, 1024>;
@compute @workgroup_size(128, 1, 1)
fn ${entry}(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let size = frame.inputRect.zw;
  let radius = min(${radius}, 384u);
  let valid = ${radius} <= 384u && all(size > vec2u(0u)) && group.z == 0u && ${rowValid} &&
    all(textureDimensions(maskIn) == size) && all(textureDimensions(maskOut) == size);
  for (var index = lane; index < 128u + 2u * radius; index = index + 128u) {
    var value = 0u;
    if (valid) {
      let p = clamp(${sample}, vec2i(0), vec2i(size) - vec2i(1));
      value = select(0u, 1u, textureLoad(maskIn, p, 0).r > 0.0);
    }
    reactiveTile[index] = value;
  }
  workgroupBarrier();
  let pixel = ${pixel};
  if (!valid || any(pixel >= size)) { return; }
  var value = 0u;
  for (var i = 0u; i <= 2u * radius; i = i + 1u) {
    if (reactiveTile[lane + i] != 0u) { value = 1u; break; }
  }
  textureStore(maskOut, vec2i(pixel), vec4f(f32(value), 0.0, 0.0, 0.0));
}
`;
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayDofReactiveSeedWGSL, createRayDofReactiveDilateWGSL,
  });
})();
