
struct GatherFrame { sizeModeSeed: vec4u, }
@group(0) @binding(0) var<uniform> frame: GatherFrame;
@group(0) @binding(1) var nearIn: texture_2d<f32>;
@group(0) @binding(2) var farIn: texture_2d<f32>;
@group(0) @binding(3) var radiusIn: texture_2d<f32>;
@group(0) @binding(4) var layerSampler: sampler;
@group(0) @binding(5) var nearOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var farOut: texture_storage_2d<rgba16float, write>;
const DISC_COUNTS = array<u32, 257>(1u, 5u, 9u, 9u, 13u, 21u, 21u, 21u, 25u, 29u, 37u, 37u, 37u, 45u, 45u, 45u, 49u, 57u, 61u, 61u, 69u, 69u, 69u, 69u, 69u, 81u, 89u, 89u, 89u, 97u, 97u, 97u, 101u, 101u, 109u, 109u, 113u, 121u, 121u, 121u, 129u, 137u, 137u, 137u, 137u, 145u, 145u, 145u, 145u, 149u, 161u, 161u, 169u, 177u, 177u, 177u, 177u, 177u, 185u, 185u, 185u, 193u, 193u, 193u, 197u, 213u, 213u, 213u, 221u, 221u, 221u, 221u, 225u, 233u, 241u, 241u, 241u, 241u, 241u, 241u, 249u, 253u, 261u, 261u, 261u, 277u, 277u, 277u, 277u, 285u, 293u, 293u, 293u, 293u, 293u, 293u, 293u, 301u, 305u, 305u, 317u, 325u, 325u, 325u, 333u, 333u, 341u, 341u, 341u, 349u, 349u, 349u, 349u, 357u, 357u, 357u, 365u, 373u, 373u, 373u, 373u, 377u, 385u, 385u, 385u, 401u, 401u, 401u, 405u, 405u, 421u, 421u, 421u, 421u, 421u, 421u, 429u, 437u, 437u, 437u, 437u, 437u, 437u, 437u, 441u, 457u, 465u, 465u, 473u, 481u, 481u, 481u, 481u, 489u, 489u, 489u, 489u, 497u, 497u, 497u, 505u, 505u, 509u, 509u, 517u, 517u, 517u, 517u, 517u, 529u, 545u, 545u, 545u, 553u, 553u, 553u, 553u, 553u, 561u, 561u, 569u, 577u, 577u, 577u, 577u, 593u, 593u, 593u, 593u, 593u, 593u, 593u, 593u, 601u, 609u, 609u, 613u, 621u, 621u, 621u, 633u, 633u, 641u, 641u, 641u, 657u, 657u, 657u, 665u, 665u, 665u, 665u, 673u, 673u, 673u, 673u, 673u, 673u, 681u, 681u, 681u, 697u, 697u, 697u, 697u, 709u, 717u, 717u, 717u, 725u, 725u, 725u, 733u, 741u, 749u, 749u, 749u, 749u, 749u, 749u, 749u, 757u, 761u, 761u, 769u, 777u, 777u, 777u, 777u, 777u, 793u, 793u, 793u, 793u, 793u, 793u, 797u);

fn discMaximum(uv: vec2f, size: vec2u) -> vec2f {
  let level = min(5u, textureNumLevels(radiusIn) - 1u);
  let coarse = textureDimensions(radiusIn, level);
  let first = vec2i(floor((uv - vec2f(16.0) / vec2f(size)) * vec2f(coarse)));
  let last = vec2i(floor((uv + vec2f(16.0) / vec2f(size)) * vec2f(coarse)));
  // Exact gather components seed the local footprint without interpolating radii.
  let localNear = textureGather(0, radiusIn, layerSampler, uv);
  let localFar = textureGather(1, radiusIn, layerSampler, uv);
  var result = vec2f(max(max(localNear.x, localNear.y), max(localNear.z, localNear.w)),
    max(max(localFar.x, localFar.y), max(localFar.z, localFar.w)));
  for (var y = 0; y < 3; y++) {
    for (var x = 0; x < 3; x++) {
      let p = first + vec2i(x, y);
      if (any(p > last)) { continue; }
      result = max(result, textureLoad(radiusIn, clamp(p, vec2i(0), vec2i(coarse) - vec2i(1)), i32(level)).xy);
    }
  }
  return clamp(result, vec2f(0.0), vec2f(32.0));
}

@compute @workgroup_size(8, 8)
fn dofGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = frame.sizeModeSeed.xy;
  if (gid.z != 0u || any(gid.xy >= size) || frame.sizeModeSeed.z < 1u || frame.sizeModeSeed.z > 3u) { return; }
  let levels = min(6u, 1u + u32(floor(log2(f32(max(size.x, size.y))))));
  if (any(textureDimensions(nearIn) != size) || any(textureDimensions(farIn) != size) ||
      any(textureDimensions(radiusIn) != size) || textureNumLevels(radiusIn) < levels ||
      any(textureDimensions(nearOut) != size) || any(textureDimensions(farOut) != size)) { return; }
  let uv = (vec2f(gid.xy) + vec2f(0.5)) / vec2f(size);
  let maximum = discMaximum(uv, size);
  let reach = i32(ceil(max(maximum.x, maximum.y) * 0.5));
  var nearLayer = vec4f(0.0);
  var farLayer = vec4f(0.0);
  for (var y = -reach; y <= reach; y++) {
    for (var x = -reach; x <= reach; x++) {
      let distanceSquared = u32(x * x + y * y);
      if (f32(distanceSquared) > max(maximum.x * maximum.x, maximum.y * maximum.y) * 0.25) { continue; }
      let p = clamp(vec2i(gid.xy) + vec2i(x, y), vec2i(0), vec2i(size) - vec2i(1));
      let radii = clamp(textureLoad(radiusIn, p, 0).xy, vec2f(0.0), vec2f(32.0));
      let squared = vec2u(floor(radii * radii * 0.25));
      if (radii.x >= 0.5 && distanceSquared <= squared.x) {
        nearLayer += textureLoad(nearIn, p, 0) / f32(DISC_COUNTS[squared.x]);
      }
      if (radii.y >= 0.5 && distanceSquared <= squared.y) {
        farLayer += textureLoad(farIn, p, 0) / f32(DISC_COUNTS[squared.y]);
      }
    }
  }
  textureStore(nearOut, vec2i(gid.xy), nearLayer);
  textureStore(farOut, vec2i(gid.xy), farLayer);
}
