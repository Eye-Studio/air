@group(0) @binding(3) var<storage,read> opticalTransportTiles:array<u32>;
struct Frame { inputRect: vec4u, params: vec4u, }
@group(0) @binding(0) var<uniform> frame: Frame;

@group(0) @binding(1) var maskIn: texture_2d<f32>;
@group(0) @binding(2) var maskOut: texture_storage_2d<rgba8unorm, write>;
var<workgroup> reactiveTile: array<u32, 1024>;
@compute @workgroup_size(128, 1, 1)
fn dofReactiveVerticalMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let size = frame.inputRect.zw;
  let radius = min(frame.params.y, 384u);
  let valid = frame.params.y <= 384u && all(size > vec2u(0u)) && group.z == 0u && group.x < size.x &&
    all(textureDimensions(maskIn) == size) && all(textureDimensions(maskOut) == size);
  for (var index = lane; index < 128u + 2u * radius; index = index + 128u) {
    var value = 0u;
    if (valid) {
      let p = clamp(vec2i(i32(group.x), i32(group.y * 128u + index) - i32(radius)), vec2i(0), vec2i(size) - vec2i(1));
      value = select(0u, 1u, textureLoad(maskIn, p, 0).r > 0.0);
    }
    reactiveTile[index] = value;
  }
  workgroupBarrier();
  let pixel = vec2u(group.x, group.y * 128u + lane);
  if (!valid || any(pixel >= size)) { return; }
  var value = 0u;
  for (var i = 0u; i <= 2u * radius; i = i + 1u) {
    if (reactiveTile[lane + i] != 0u) { value = 1u; break; }
  }

  let opticalTileSize=(size+7u)/8u;
  let opticalWords=opticalTileSize.x*opticalTileSize.y;
  if(frame.params.w!=opticalWords||arrayLength(&opticalTransportTiles)<opticalWords){value=1u;}
  else {value|=select(0u,1u,opticalTransportTiles[(pixel.y/8u)*opticalTileSize.x+pixel.x/8u]!=0u);}
  textureStore(maskOut, vec2i(pixel), vec4f(f32(value), 0.0, 0.0, 0.0));
}
