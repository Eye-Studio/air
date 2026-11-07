struct Frame { inputRect: vec4u, params: vec4u, }
@group(0) @binding(0) var<uniform> frame: Frame;

@group(0) @binding(1) var maskIn: texture_2d<f32>;
@group(0) @binding(2) var maskOut: texture_storage_2d<rgba8unorm, write>;
var<workgroup> reactiveTile: array<u32, 1024>;
@compute @workgroup_size(128, 1, 1)
fn dofReactiveHorizontalMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let size = frame.inputRect.zw;
  let radius = min(frame.params.x, 384u);
  let valid = frame.params.x <= 384u && all(size > vec2u(0u)) && group.z == 0u && group.y < size.y &&
    all(textureDimensions(maskIn) == size) && all(textureDimensions(maskOut) == size);
  for (var index = lane; index < 128u + 2u * radius; index = index + 128u) {
    var value = 0u;
    if (valid) {
      let p = clamp(vec2i(i32(group.x * 128u + index) - i32(radius), i32(group.y)), vec2i(0), vec2i(size) - vec2i(1));
      value = select(0u, 1u, textureLoad(maskIn, p, 0).r > 0.0);
    }
    reactiveTile[index] = value;
  }
  workgroupBarrier();
  let pixel = vec2u(group.x * 128u + lane, group.y);
  if (!valid || any(pixel >= size)) { return; }
  var value = 0u;
  for (var i = 0u; i <= 2u * radius; i = i + 1u) {
    if (reactiveTile[lane + i] != 0u) { value = 1u; break; }
  }
  textureStore(maskOut, vec2i(pixel), vec4f(f32(value), 0.0, 0.0, 0.0));
}
