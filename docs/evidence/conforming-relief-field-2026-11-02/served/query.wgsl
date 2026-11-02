
struct ProbeFrame { cam:vec4f, body:vec4f, flags:vec4u }
@group(0) @binding(0) var<uniform> frame:ProbeFrame;
@group(0) @binding(1) var<storage,read> positions:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4f>;
fn uCamPos()->vec3f{return frame.cam.xyz;}
fn uBodyCenter()->vec3f{return frame.body.xyz;}
fn uGravityBodyRadius()->f32{return frame.cam.w;}
fn uCameraHeight()->f32{return frame.body.w;}



struct PointHeightFrame {
  anchor: vec4f, east: vec4f, north: vec4f, up: vec4f,
  grid: vec4f, projection: vec4f, gradient: vec4f, contract: vec4f,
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
  let correction = x * x / (sqrt(h * h + x * x) + h);
  return frame.grid.xy + vec2f(atan2(x, h), atan2(y - s * correction, z + c * correction)) * frame.grid.zw;
}
fn pointHeightSample(offset: u32,
  frame: PointHeightFrame, coordinate: vec2f) -> vec2f {
  let size = vec2u(u32(frame.east.w), u32(frame.north.w));
  if (any(size < vec2u(3u)) || any(size > vec2u(1025u))) { return vec2f(0.0); }
  let count = size.x * size.y;
  let available = arrayLength(&globalRelief);
  if (offset > available || count > available - offset) { return vec2f(0.0); }
  let last = vec2f(size - vec2u(1u));
  if (any(coordinate < vec2f(0.0)) || any(coordinate > last)) { return vec2f(0.0); }
  let a = vec2u(floor(coordinate));
  let b = min(a + vec2u(1u), size - vec2u(1u));
  let f = fract(coordinate);
  let rowA = mix(globalRelief[offset + a.y * size.x + a.x], globalRelief[offset + a.y * size.x + b.x], f.x);
  let rowB = mix(globalRelief[offset + b.y * size.x + a.x], globalRelief[offset + b.y * size.x + b.x], f.x);
  let edge = min(coordinate, last - coordinate);
  let weight = smoothstep(vec2f(0.0), vec2f(frame.up.w), edge);
  return vec2f(mix(rowA, rowB, f.y), weight.x * weight.y);
}

// Header16 + global EPSG:4326 heights + optional bounded fine residency.
@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;

const GLOBAL_RELIEF_HDR: i32 = 16;
const GLOBAL_RELIEF_MAX_W: f32 = 4320.0;
const GLOBAL_RELIEF_MAX_H: f32 = 2160.0;
const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;
const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;

fn globalReliefIndexOk(idx: i32) -> bool {
  return idx >= 0 && u32(idx) < arrayLength(&globalRelief);
}





fn globalReliefReadElev(idx: i32) -> f32 {
  if (!globalReliefIndexOk(idx)) { return 0.0; }
  return globalRelief[idx];
}

fn globalReliefWrapX(cx: i32, width: i32) -> i32 {
  // Keep remainder operands nonnegative on every backend, including at ix=-1.
  // -1-cx also stays representable when cx is the minimum signed integer.
  if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
  return cx % width;
}

fn globalReliefTexel(cx: i32, cy: i32, width: i32, height: i32) -> f32 {
  let yy = clamp(cy, 0, height - 1);
  return globalReliefReadElev(GLOBAL_RELIEF_HDR + yy * width + globalReliefWrapX(cx, width));
}

fn globalReliefCoarseHeight(lat: f32, lon: f32) -> f32 {
  let w = globalRelief[2];
  let h = globalRelief[3];
  let northPole = globalRelief[7];
  let southPole = globalRelief[8];
  let width = i32(w);
  let height = i32(h);
  var lonN = lon + 180.0;
  lonN = lonN - 360.0 * floor(lonN / 360.0);
  if (lonN < 0.0) { lonN = lonN + 360.0; }
  let x = lonN / 360.0 * w - 0.5;
  let rawY = (90.0 - lat) / 180.0 * h - 0.5;
  let y = clamp(rawY, 0.0, h - 1.0);
  let ix = i32(floor(x));
  let iy = i32(floor(y));
  let fx = x - f32(ix);
  let fy = y - f32(iy);
  if (rawY < 0.0) {
    let row0 = globalReliefTexel(ix, 0, width, height) * (1.0 - fx)
      + globalReliefTexel(ix + 1, 0, width, height) * fx;
    return northPole + (row0 - northPole) * (rawY + 0.5) * 2.0;
  }
  if (rawY > h - 1.0) {
    let rowS = globalReliefTexel(ix, height - 1, width, height) * (1.0 - fx)
      + globalReliefTexel(ix + 1, height - 1, width, height) * fx;
    return southPole + (rowS - southPole) * (h - 0.5 - rawY) * 2.0;
  }
  let rowA = globalReliefTexel(ix, iy, width, height) * (1.0 - fx)
    + globalReliefTexel(ix + 1, iy, width, height) * fx;
  let rowB = globalReliefTexel(ix, min(height - 1, iy + 1), width, height) * (1.0 - fx)
    + globalReliefTexel(ix + 1, min(height - 1, iy + 1), width, height) * fx;
  return rowA * (1.0 - fy) + rowB * fy;
}

fn globalReliefFineCoordinate(lat: f32, lon: f32) -> vec2f {
  var east = lon + 180.0 - globalRelief[11] * 5.0;
  east = east - 360.0 * floor(east / 360.0);
  return vec2f(east, 90.0 - globalRelief[12] * 5.0 - lat);
}

fn globalReliefFineWeight(coordinate: vec2f) -> f32 {
  if (globalRelief[9] == 0.0 || any(coordinate <= vec2f(0.0)) || any(coordinate >= vec2f(10.0))) { return 0.0; }
  let edges = min(coordinate, vec2f(10.0) - coordinate);
  let weights = smoothstep(vec2f(0.0), vec2f(0.5), edges);
  return weights.x * weights.y;
}

fn globalReliefPrimaryHeight(lat: f32, lon: f32) -> f32 {
  let coarse = globalReliefCoarseHeight(lat, lon);
  if (globalRelief[9] == 0.0) { return coarse; }
  let coordinate = globalReliefFineCoordinate(lat, lon);
  let weight = globalReliefFineWeight(coordinate);
  if (weight <= 0.0) { return coarse; }
  let cell = coordinate * 60.0 + vec2f(0.5);
  let ij = vec2i(floor(cell));
  let f = fract(cell);
  let offset = i32(globalRelief[9]) + ij.y * 602 + ij.x;
  let rowA = mix(globalReliefReadElev(offset), globalReliefReadElev(offset + 1), f.x);
  let rowB = mix(globalReliefReadElev(offset + 602), globalReliefReadElev(offset + 603), f.x);
  return mix(coarse, mix(rowA, rowB, f.y), weight);
}

fn globalReliefCameraCoordinate(lat: f32, lon: f32) -> vec2f {
  let descriptor = globalReliefCameraDescriptor();
  var east = lon + 180.0 - globalRelief[descriptor + 2u] * 5.0;
  east = east - 360.0 * floor(east / 360.0);
  return vec2f(east, 90.0 - globalRelief[descriptor + 3u] * 5.0 - lat);
}

fn globalReliefCameraHeight(lat: f32, lon: f32, coarse: f32) -> f32 {
  let descriptor = globalReliefCameraDescriptor();
  let coordinate = globalReliefCameraCoordinate(lat, lon);
  if (any(coordinate <= vec2f(0.0)) || any(coordinate >= vec2f(10.0))) { return coarse; }
  let edges = min(coordinate, vec2f(10.0) - coordinate);
  let weights = smoothstep(vec2f(0.0), vec2f(0.5), edges);
  let cell = coordinate * 60.0 + vec2f(0.5);
  let ij = vec2i(floor(cell));
  let f = fract(cell);
  let offset = i32(globalRelief[descriptor]) + ij.y * 602 + ij.x;
  let rowA = mix(globalReliefReadElev(offset), globalReliefReadElev(offset + 1), f.x);
  let rowB = mix(globalReliefReadElev(offset + 602), globalReliefReadElev(offset + 603), f.x);
  return mix(coarse, mix(rowA, rowB, f.y), weights.x * weights.y);
}

fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {
  if (globalReliefParentVersion() != 2.0) { return globalReliefPrimaryHeight(lat, lon); }
  let coordinate = globalReliefFineCoordinate(lat, lon);
  let outsideLon = select(min(coordinate.x - 10.0, 360.0 - coordinate.x), 0.0, coordinate.x <= 10.0);
  let outsideLat = max(max(-coordinate.y, coordinate.y - 10.0), 0.0);
  let mask = smoothstep(0.0, 0.5, length(vec2f(outsideLon, outsideLat)));
  // Camera detail is zero throughout the primary actor-owned support.
  if (mask <= 0.0) { return globalReliefPrimaryHeight(lat, lon); }
  let coarse = globalReliefCoarseHeight(lat, lon);
  return coarse + (globalReliefCameraHeight(lat, lon, coarse) - coarse) * mask;
}

fn globalReliefRadialAltitude(pos: vec3f) -> f32 {
  let R = uGravityBodyRadius();
  let up = normalize(uCamPos() - uBodyCenter());
  let d = pos - uCamPos();
  let vertical = dot(d, up);
  let tangent = d - up * vertical;
  let camH = uCameraHeight() + vertical;
  let tt = dot(tangent, tangent);
  return (camH * (2.0 * R + camH) + tt) / (sqrt((R + camH) * (R + camH) + tt) + R);
}

fn globalReliefParentVersion() -> f32 {
  if (globalRelief[0] >= 3.0) { return globalRelief[u32(globalRelief[15])]; }
  return globalRelief[0];
}
fn globalReliefCameraDescriptor() -> u32 {
  if (globalRelief[0] >= 3.0) { return u32(globalRelief[u32(globalRelief[15]) + 1u]); }
  return u32(globalRelief[15]);
}
fn globalReliefPointVector(offset: u32) -> vec4f {
  return vec4f(globalRelief[offset], globalRelief[offset + 1u], globalRelief[offset + 2u], globalRelief[offset + 3u]);
}
fn globalReliefPointFrameAt(descriptor: u32) -> PointHeightFrame {
  let f = descriptor + 4u;
  return PointHeightFrame(globalReliefPointVector(f), globalReliefPointVector(f + 4u),
    globalReliefPointVector(f + 8u), globalReliefPointVector(f + 12u), globalReliefPointVector(f + 16u),
    globalReliefPointVector(f + 20u), globalReliefPointVector(f + 24u), globalReliefPointVector(f + 28u));
}
fn globalReliefPointFrame() -> PointHeightFrame {
  return globalReliefPointFrameAt(u32(globalRelief[15]));
}
fn globalReliefPointSampleAt(descriptor: u32, pos: vec3f) -> vec2f {
  let frame = globalReliefPointFrameAt(descriptor);
  return pointHeightSample(u32(globalRelief[descriptor + 2u]), frame, pointHeightCoordinate(frame, pos));
}
fn globalReliefPointSample(pos: vec3f) -> vec2f {
  return globalReliefPointSampleAt(u32(globalRelief[15]), pos);
}





fn globalReliefPointActorMask(pos: vec3f) -> f32 {
  let frame = globalReliefPointFrame();
  let coordinate = pointHeightCoordinate(frame, pos);
  let last = vec2f(frame.east.w, frame.north.w) - vec2f(1.0);
  let moat = globalRelief[u32(globalRelief[15]) + 38u];
  let outside = min(max(max(-coordinate, coordinate - last), vec2f(0.0)), vec2f(moat));
  return smoothstep(0.0, moat, length(outside));
}

fn globalReliefDirection(pos: vec3f) -> vec3f {
  let up = normalize(uCamPos() - uBodyCenter());
  let d = pos - uCamPos();
  return normalize(up * (uGravityBodyRadius() + uCameraHeight()) + d);
}

fn globalReliefLatLon(dir: vec3f) -> vec2f {
  return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));
}

fn globalReliefField(pos: vec3f) -> f32 {
  let ll = globalReliefLatLon(globalReliefDirection(pos));
  var height = globalReliefSampleHeight(ll.x, ll.y);
  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let sample = globalReliefPointSample(pos);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);
    }
  }
  return globalReliefRadialAltitude(pos) - height;
}

// w distinguishes a ray-direction bound from a spatial Lipschitz bound.








@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&positions)){return;}
 let pos=positions[id.x].xyz;
 let altitude=globalReliefRadialAltitude(pos);
 let ll=globalReliefLatLon(globalReliefDirection(pos));
 let parent=altitude-globalReliefSampleHeight(ll.x,ll.y);
 let sample=globalReliefPointSample(pos);
 let field=select(globalReliefField(pos),parent,frame.flags.x==1u);
 results[id.x*2u]=vec4f(field,altitude,sample);
 results[id.x*2u+1u]=vec4f(f32(id.x),1234567.0,f32(frame.flags.x),1.0);
}