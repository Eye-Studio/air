struct Frame { inputRect: vec4u, params: vec4u, }
@group(0) @binding(0) var<uniform> frame: Frame;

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
