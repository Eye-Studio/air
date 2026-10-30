fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCameraHeight()->f32{return 5000.;} fn uCamPos()->vec3f{return vec3f(0.);}
fn uBodyCenter()->vec3f{return vec3f(-2181705.75,-5273465.5,-2843254.25);}
fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {
  // Keep altitude separate from the planet radius, including for secondary rays.
  let up = normalize(uCamPos() - uBodyCenter());
  let rel = ro - uCamPos();
  let radialOffset = dot(rel, up);
  let tangent = rel - up * radialOffset;
  let h = (uCameraHeight() + radialOffset) + (uGravityBodyRadius() - radius);
  let c = h * (2.0 * radius + h) + dot(tangent, tangent);
  let b = (radius + h) * dot(up, rd) + dot(tangent, rd);
  let a = dot(rd, rd);
  let disc = b * b - a * c;
  if (disc < 0.0) {
    return vec2f(-1.0);
  }
  // The small root c/q avoids subtracting two almost equal million-meter values.
  let q = -b - select(-sqrt(disc), sqrt(disc), b >= 0.0);
  if (abs(q) < 1.0e-12) { return vec2f(-b / a); }
  let t0 = q / a;
  let t1 = c / q;
  return vec2f(min(t0, t1), max(t0, t1));
}
var<private> queryCount:u32=0u;
var<private> advanceCount:u32=0u;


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

fn globalReliefHeaderOk() -> bool {
  if (!globalReliefIndexOk(GLOBAL_RELIEF_HDR - 1)) { return false; }
  let version = globalRelief[0];
  let enabled = globalRelief[1];
  let w = globalRelief[2];
  let h = globalRelief[3];
  let minH = globalRelief[4];
  let maxH = globalRelief[5];
  let L = globalRelief[6];
  if (version != version || enabled != enabled || w != w || h != h) { return false; }
  if (minH != minH || maxH != maxH || L != L) { return false; }
  if ((version != 1.0 && version != 2.0 && version != 3.0 && version != 4.0) || enabled <= 0.5) { return false; }
  if (w != floor(w) || h != floor(h)) { return false; }
  if (w < 2.0 || w > GLOBAL_RELIEF_MAX_W || h < 2.0 || h > GLOBAL_RELIEF_MAX_H) { return false; }
  if (!(L >= 1.0 && L <= 10000.0) || maxH < minH || minH < -12000.0 || maxH > 10000.0) { return false; }
  if (!(abs(globalRelief[7]) <= 12000.0 && abs(globalRelief[8]) <= 12000.0)) { return false; }
  let need = u32(GLOBAL_RELIEF_HDR) + u32(w) * u32(h);
  if (arrayLength(&globalRelief) < need) { return false; }
  var parentVersion = version;
  var cameraPointer = globalRelief[15];
  var parentEnd = arrayLength(&globalRelief);
  if (version == 3.0 || version == 4.0) {
    let raw = globalRelief[15];
    if (!(raw >= f32(need) && raw == floor(raw) && raw <= f32(arrayLength(&globalRelief)))) { return false; }
    let d = u32(raw);
    if (arrayLength(&globalRelief) - d < 40u) { return false; }
    parentVersion = globalRelief[d]; cameraPointer = globalRelief[d + 1u]; parentEnd = d;
    let fw = globalRelief[d + 11u]; let fh = globalRelief[d + 15u];
    if (!(fw >= 3.0 && fw <= 1025.0 && fw == floor(fw) && fh >= 3.0 && fh <= 1025.0 && fh == floor(fh))) { return false; }
    if (globalRelief[d + 2u] != f32(d + 40u) || globalRelief[d + 32u] != 1.0 || globalRelief[d + 33u] != 3855.0
      || !(globalRelief[d + 3u] >= 1.0 && globalRelief[d + 3u] <= L) || !(globalRelief[d + 36u] > 0.0)
      || arrayLength(&globalRelief) < d + 40u + u32(fw) * u32(fh)) { return false; }
    if (version == 4.0) {
      let rawCamera = globalRelief[d + 37u];
      let actorEnd = d + 40u + u32(fw) * u32(fh);
      if (rawCamera != f32(actorEnd) || arrayLength(&globalRelief) < actorEnd + 40u) { return false; }
      let c = actorEnd;
      let cw = globalRelief[c + 11u]; let ch = globalRelief[c + 15u];
      if (!(cw >= 3.0 && cw <= 1025.0 && cw == floor(cw) && ch >= 3.0 && ch <= 1025.0 && ch == floor(ch))
        || globalRelief[c + 2u] != f32(c + 40u) || globalRelief[c + 32u] != 1.0 || globalRelief[c + 33u] != 3855.0
        || globalRelief[c] != parentVersion || globalRelief[c + 1u] != cameraPointer || globalRelief[c + 3u] != globalRelief[d + 3u]
        || !(globalRelief[c + 36u] > 0.0) || arrayLength(&globalRelief) < c + 40u + u32(cw) * u32(ch)
        || globalRelief[c + 37u] != 0.0 || globalRelief[c + 38u] != 0.0 || globalRelief[c + 39u] != 0.0
        || !(globalRelief[d + 38u] >= 1.0 && globalRelief[d + 38u] <= 64.0 && globalRelief[d + 38u] == floor(globalRelief[d + 38u]))
        || !(globalRelief[d + 39u] >= globalRelief[d + 3u] && globalRelief[d + 39u] <= L)) { return false; }
    }
  }
  if (parentVersion != 1.0 && parentVersion != 2.0) { return false; }
  let fineOffset = globalRelief[9];
  if (fineOffset == 0.0) { return parentVersion == 1.0 && cameraPointer == 0.0 && (version < 3.0 || parentEnd == need); }
  let primaryOk = fineOffset == f32(need) && globalRelief[10] == 602.0
    && globalRelief[11] >= 0.0 && globalRelief[11] < 72.0 && globalRelief[11] == floor(globalRelief[11])
    && globalRelief[12] >= 1.0 && globalRelief[12] <= 33.0 && globalRelief[12] == floor(globalRelief[12])
    && globalRelief[13] == 0.5 && globalRelief[14] == 10800.0
    && arrayLength(&globalRelief) >= need + 602u * 602u;
  if (!primaryOk) { return false; }
  if (parentVersion == 1.0) { return cameraPointer == 0.0 && (version < 3.0 || parentEnd == need + 602u * 602u); }
  let descriptor = need + 602u * 602u;
  if (cameraPointer != f32(descriptor) || parentEnd < descriptor + 7u + 602u * 602u
    || (version >= 3.0 && parentEnd != descriptor + 7u + 602u * 602u)) { return false; }
  return globalRelief[descriptor] == f32(descriptor + 7u) && globalRelief[descriptor + 1u] == 602.0
    && globalRelief[descriptor + 2u] >= 0.0 && globalRelief[descriptor + 2u] < 72.0
    && globalRelief[descriptor + 2u] == floor(globalRelief[descriptor + 2u])
    && globalRelief[descriptor + 3u] >= 1.0 && globalRelief[descriptor + 3u] <= 33.0
    && globalRelief[descriptor + 3u] == floor(globalRelief[descriptor + 3u])
    && globalRelief[descriptor + 4u] == 0.5 && globalRelief[descriptor + 5u] == 10800.0
    && globalRelief[descriptor + 6u] == 0.5;
}

fn globalReliefEnabled() -> bool {
  return globalReliefHeaderOk();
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
fn globalReliefPointDistanceAt(d: u32, pos: vec3f) -> f32 {
  return length(pos - globalReliefPointVector(d + 4u).xyz) - globalRelief[d + 36u];
}
fn globalReliefPointDistance(pos: vec3f) -> f32 {
  return globalReliefPointDistanceAt(u32(globalRelief[15]), pos);
}
fn globalReliefPointTraceDistance(d: u32, pos: vec3f) -> f32 {
  let broad = globalReliefPointDistanceAt(d, pos);
  if (broad > 1.0) { return broad; }
  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
  let last = vec2f(frame.east.w, frame.north.w) - vec2f(1.0);
  let outside = max(max(-coordinate, coordinate - last), vec2f(0.0));
  if (all(outside <= vec2f(0.0))) { return -1.0; }
  let latitude = atan2(frame.projection.x, frame.projection.y) + (coordinate.y - frame.grid.y) / frame.grid.w;
  let angular = min(outside / abs(frame.grid.zw), vec2f(1.57079632679));
  // Cone/meridian distances bound entry to the angular support even inside
  // its much larger broad-phase ball. Account for frame roundoff explicitly.
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  return radius * max(sin(angular.y), max(0.0, cos(latitude) - 0.00001) * sin(angular.x)) - 2.0;
}
fn globalReliefIntervalProduct(a: vec2f, b: vec2f) -> vec2f {
  let p = vec4f(a.x * b.x, a.x * b.y, a.y * b.x, a.y * b.y);
  return vec2f(min(min(p.x, p.y), min(p.z, p.w)), max(max(p.x, p.y), max(p.z, p.w)));
}
fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32) -> vec3f {
  let frame = globalReliefPointFrameAt(d);
  let coordinate = pointHeightCoordinate(frame, pos);
  let size = vec2u(u32(frame.east.w), u32(frame.north.w));
  let last = vec2f(size - vec2u(1u));
  let lower = clamp(floor(coordinate) - vec2f(1.0), vec2f(0.0), last - vec2f(3.0));
  let upper = lower + vec2f(3.0);
  if (any(coordinate - lower <= vec2f(0.125)) || any(upper - coordinate <= vec2f(0.125))) { return vec3f(-1.0, 0.0, 0.0); }
  let first = vec2u(lower);
  if (any(first + vec2u(3u) >= size)) { return vec3f(-1.0, 0.0, 0.0); }
  let cosine = cos(abs(atan2(frame.projection.x, frame.projection.y)) + frame.grid.y / abs(frame.grid.w));
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  let edge = min(coordinate - lower, upper - coordinate) / abs(frame.grid.zw);
  let reach = radius * min(sin(edge.y), cosine * sin(edge.x)) - 2.0;
  // A local domain cannot improve a step already certified beyond its edge.
  // Avoid both fine-node loads and unnecessary cell-by-cell traversal there.
  if (reach <= safeDistance) { return vec3f(-1.0, 0.0, 0.0); }
  let data = u32(globalRelief[d + 2u]);
  var dx = vec2f(1e30, -1e30); var dy = vec2f(1e30, -1e30); var previous = vec4f(0.0);
  var heights = vec2f(1e30, -1e30);
  for (var y = 0u; y < 4u; y++) {
    let row = globalReliefPointVector(data + (first.y + y) * size.x + first.x);
    heights = vec2f(min(heights.x, min(min(row.x, row.y), min(row.z, row.w))), max(heights.y, max(max(row.x, row.y), max(row.z, row.w))));
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)), max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) { let delta = row - previous; dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))), max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w)))); }
    previous = row;
  }
  // Bilinear derivatives lie between adjacent node differences. Bound their
  // signed contribution along this ray, including basis/radius variation in
  // the entire local rectangle, rather than charging its worst slope in every
  // direction (which stalls almost-tangent rays above otherwise empty cells).
  let span = (upper - lower) / abs(frame.grid.zw);
  let latitude = atan2(frame.projection.x, frame.projection.y) + (coordinate.y - frame.grid.y) / frame.grid.w;
  let cosMin = max(0.000001, cos(abs(latitude) + span.y) - 0.00001);
  let cosMax = min(1.0, cos(max(0.0, abs(latitude) - span.y)) + 0.00001);
  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;
  let blendAxes = (lower < vec2f(frame.up.w)) | (upper > last - vec2f(frame.up.w));
  if (any(blendAxes)) {
    // The transition belt is the same radial blend, not an independent plane.
    // Bound the local point/parent difference and the smoothstep gradient.
    let parentSlope = sqrt(max(0.0, globalRelief[d + 3u] * globalRelief[d + 3u] - 1.0));
    let ll = globalReliefLatLon(globalReliefDirection(pos));
    let parentHeight = globalReliefSampleHeight(ll.x, ll.y);
    let delta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight)) + parentSlope * outer * length(span);
    let fineSlope = length(vec2f(max(abs(dx.x), abs(dx.y)) * frame.grid.z / cosMin,
      max(abs(dy.x), abs(dy.y)) * abs(frame.grid.w))) / radius;
    let blendSlope = 1.5 * delta / (frame.up.w * radius) * length(select(vec2f(0.0), abs(frame.grid.zw) / vec2f(cosMin, 1.0), blendAxes));
    let slope = max(parentSlope, fineSlope) + blendSlope;
    return vec3f(sqrt(1.0 + slope * slope) * 1.001, reach, 0.0);
  }
  let direction = globalReliefDirection(pos);
  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));
  let north = cross(direction, east);
  let rdLen = length(rd);
  let eastSpeed = globalReliefIntervalProduct(vec2f(dot(rd, east)) + vec2f(-1.0, 1.0) * span.x * rdLen,
    vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
  let northSpeed = globalReliefIntervalProduct(vec2f(dot(rd, north)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen,
    vec2f(1.0 / outer, 1.0 / radius));
  let longitudeRate = globalReliefIntervalProduct(dx * frame.grid.z, eastSpeed);
  let latitudeRate = globalReliefIntervalProduct(dy.yx * frame.grid.w, northSpeed);
  let radialRate = vec2f(dot(rd, direction)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen;
  let derivative = radialRate - longitudeRate.yx - latitudeRate.yx;
  return vec3f((max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen, reach, 1.0);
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
fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {
  queryCount++;
  if (globalRelief[0] >= 3.0) {
    let d = u32(globalRelief[15]);
    var distance = globalReliefPointTraceDistance(d, pos);
    var localDescriptor = d;
    if (globalRelief[0] == 4.0) {
      let camera = u32(globalRelief[d + 37u]);
      let cameraDistance = globalReliefPointTraceDistance(camera, pos);
      if (distance <= 1.0 && cameraDistance > 1.0) {
        let field = globalReliefField(pos);
        let bound = globalRelief[d + 39u];
        let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
        let local = globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance, abs(field) / rate * length(rd)));
        if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), min(cameraDistance, local.y), local.z); }
        return vec4f(field, bound, cameraDistance, 0.0);
      }
      // A distant camera window has no actor moat in its entire root support.
      // Overlapping windows retain their certified combined bound.
      let actorFrame = globalReliefPointFrame();
      let moat = uGravityBodyRadius() * globalRelief[d + 38u] * (1.0 / actorFrame.grid.z + 1.0 / abs(actorFrame.grid.w)) + 8.0;
      let separate = length(globalReliefPointVector(d + 4u).xyz - globalReliefPointVector(camera + 4u).xyz)
        > globalRelief[d + 36u] + globalRelief[camera + 36u] + moat;
      localDescriptor = select(0u, camera, distance > 1.0 && cameraDistance <= 1.0 && separate);
      distance = min(distance, cameraDistance);
    }
    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);
    }
    if (localDescriptor > 0u) {
      let field = globalReliefField(pos);
      let bound = globalRelief[6];
      let rate = min(bound * length(rd), length(rd) + sqrt(max(0.0, bound * bound - 1.0)) * tangentSpeed);
      let local = globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd));
      if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), local.y, local.z); }
      return vec4f(field, bound, 1e30, 0.0);
    }
  }
  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);
}

fn globalReliefNormal(pos: vec3f) -> vec3f {
  let R = uGravityBodyRadius();
  let dir = globalReliefDirection(pos);
  let ll = globalReliefLatLon(dir);
  let primaryCoordinate = globalReliefFineCoordinate(ll.x, ll.y);
  var fineWeight = globalReliefFineWeight(primaryCoordinate);
  if (globalReliefParentVersion() == 2.0 && fineWeight <= 0.0
    && (any(primaryCoordinate < vec2f(0.0)) || any(primaryCoordinate > vec2f(10.0)))) {
    fineWeight = globalReliefFineWeight(globalReliefCameraCoordinate(ll.x, ll.y));
  }
  let gridHeight = select(globalRelief[3], 10800.0, fineWeight > 0.0);
  let cellAng = 3.14159265 / max(gridHeight, 2.0);
  var eps = max(R * cellAng, 1.0);
  if (globalRelief[0] >= 3.0 && globalReliefPointDistance(pos) <= 1.0) {
    let pointFrame = globalReliefPointFrame();
    eps = max(1.0, R * min(1.0 / abs(pointFrame.grid.w), pointFrame.projection.y / abs(pointFrame.grid.z)));
  }
  if (globalRelief[0] == 4.0) {
    let cameraDescriptor = u32(globalRelief[u32(globalRelief[15]) + 37u]);
    if (globalReliefPointDistanceAt(cameraDescriptor, pos) <= 1.0) {
      let pointFrame = globalReliefPointFrameAt(cameraDescriptor);
      eps = min(eps, max(1.0, R * min(1.0 / abs(pointFrame.grid.w), pointFrame.projection.y / abs(pointFrame.grid.z))));
    }
  }
  var east = cross(vec3f(0.0, 1.0, 0.0), dir);
  if (dot(east, east) < 1.0e-20) {
    east = vec3f(1.0, 0.0, 0.0);
  } else {
    east = normalize(east);
  }
  let north = normalize(cross(dir, east));
  let inv = 0.5 / eps;
  let fe = globalReliefField(pos + east * eps);
  let fw = globalReliefField(pos - east * eps);
  let fieldNorth = globalReliefField(pos + north * eps);
  let fs = globalReliefField(pos - north * eps);
  return normalize(east * ((fe - fw) * inv) + north * ((fieldNorth - fs) * inv) + dir);
}

fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let miss = -1.0;
  if (!globalReliefEnabled()) { return miss; }
  let R = uGravityBodyRadius();
  if (R < 0.5) { return miss; }
  let maxH = globalRelief[5];
  let shell = intersectGravityBodyShellRange(ro, rd, R + maxH);
  var tEnter = max(minT, shell.x);
  let tExit = min(maxT, shell.y);
  if (tEnter < 0.0) { tEnter = 0.0; }
  if (!(tEnter <= tExit)) { return miss; }
  let rdLen = length(rd);
  if (!(rdLen > 1.0e-12)) { return miss; }
  // Ray angular momentum is constant along a straight ray. Before the first
  // surface root r >= R+minHeight, so this bounds its tangential speed without
  // applying the worst terrain slope to the radial component as well.
  var tangentSpeed = 0.0;
  if (globalRelief[0] >= 3.0) {
    let bodyRayOrigin = normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos();
    tangentSpeed = min(rdLen, length(cross(bodyRayOrigin, rd)) / (R + globalRelief[4]));
  }
  let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0);
  var t = tEnter;
  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);
  var f = trace.x;
  var retryConservative = false;
  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return t;
  }
  for (var i = 0; i < stepLimit; i = i + 1) {
    var rate = trace.y * rdLen;
    if (globalRelief[0] >= 3.0 && trace.w < 0.5) {
      rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);
    var tNext = min(t + stepT, tExit);
    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
    let fNext = nextTrace.x;
    // Equal-sign endpoint exclusion balls must overlap to certify the whole
    // enlarged segment. Otherwise retry the original safe step, not a root
    // bracket that could have jumped over an earlier terrain intersection.
    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
      continue;
    }
    retryConservative = false;
    let tol = max(0.05, abs(tNext) * 1.0e-6);
    if (abs(fNext) <= tol) {
      return tNext;
    }
    if (f * fNext <= 0.0) {
      let denom = fNext - f;
      var tHit = tNext;
      if (abs(denom) > 1.0e-30) {
        tHit = t - f * (tNext - t) / denom;
      }
      tHit = clamp(tHit, tEnter, tExit);
      return tHit;
    }
    if (tNext >= tExit - 1.0e-12) { return miss; }
    t = tNext;
    f = fNext;
    trace = nextTrace;
  }
  return miss;
}

fn intersectGlobalRelief(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> vec4f {
  let t = intersectGlobalReliefDistance(ro, rd, minT, maxT);
  if (t < 0.0) { return vec4f(-1.0); }
  return vec4f(t, globalReliefNormal(ro + rd * t));
}

const reliefRangeMinNormal: f32 = 1.1754943508222875e-38;
const reliefRangeInvalid: vec2f = vec2f(-1e30, 1e30);

fn reliefRangeValid(a: vec2f) -> bool {
  return all(a == a) && all(abs(a) < vec2f(1e29)) && a.x <= a.y;
}

fn reliefRangeNeighbor(value: f32, count: u32, upward: bool) -> f32 {
  // Handle zero/subnormals before integer stepping can cross the sign boundary.
  if (abs(value) < reliefRangeMinNormal) {
    return select(-reliefRangeMinNormal, reliefRangeMinNormal, upward);
  }
  let bits = bitcast<u32>(value);
  if ((value > 0.0) == upward) { return bitcast<f32>(bits + count); }
  return bitcast<f32>(bits - count);
}

fn reliefRangePad(low: f32, high: f32, ulps: u32) -> vec2f {
  let a = vec2f(low, high);
  if (!reliefRangeValid(a) || ulps > 65536u) { return reliefRangeInvalid; }
  var lo = reliefRangeNeighbor(a.x, ulps, false);
  var hi = reliefRangeNeighbor(a.y, ulps, true);
  if (abs(lo) < reliefRangeMinNormal) { lo = -reliefRangeMinNormal; }
  if (abs(hi) < reliefRangeMinNormal) { hi = reliefRangeMinNormal; }
  let result = vec2f(lo, hi);
  if (!reliefRangeValid(result)) { return reliefRangeInvalid; }
  return result;
}

fn reliefRangeScalar(value: f32) -> vec2f {
  if (!reliefRangeValid(vec2f(value))) { return reliefRangeInvalid; }
  if (abs(value) < reliefRangeMinNormal) {
    return vec2f(-reliefRangeMinNormal, reliefRangeMinNormal);
  }
  return vec2f(value);
}

fn reliefRangeFtz(a: vec2f) -> vec2f {
  if (!reliefRangeValid(a)) { return reliefRangeInvalid; }
  var lo = a.x; var hi = a.y;
  if (abs(lo) < reliefRangeMinNormal) { lo = -reliefRangeMinNormal; }
  if (abs(hi) < reliefRangeMinNormal) { hi = reliefRangeMinNormal; }
  return vec2f(lo, hi);
}

fn reliefRangeAdd(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  return reliefRangePad(a.x + b.x, a.y + b.y, 4u);
}

fn reliefRangeSub(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  return reliefRangePad(a.x - b.y, a.y - b.x, 4u);
}

fn reliefRangeMul(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  let aa = max(abs(a.x), abs(a.y));
  let bb = max(abs(b.x), abs(b.y));
  // Reject well before overflow; do not form an overflowing test product.
  if (aa > 1.0 && bb > 1e28 / aa) { return reliefRangeInvalid; }
  let p = vec4f(a.x * b.x, a.x * b.y, a.y * b.x, a.y * b.y);
  return reliefRangePad(min(min(p.x, p.y), min(p.z, p.w)),
    max(max(p.x, p.y), max(p.z, p.w)), 4u);
}

fn reliefRangeDiv(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  if (!(b.x >= reliefRangeMinNormal || b.y <= -reliefRangeMinNormal)) { return reliefRangeInvalid; }
  let smallest = min(abs(b.x), abs(b.y));
  let largest = max(abs(a.x), abs(a.y));
  if (smallest < 1.0 && largest > 1e28 * smallest) { return reliefRangeInvalid; }
  let p = vec4f(a.x / b.x, a.x / b.y, a.y / b.x, a.y / b.y);
  return reliefRangePad(min(min(p.x, p.y), min(p.z, p.w)),
    max(max(p.x, p.y), max(p.z, p.w)), 4u);
}

fn reliefRangeSquare(aInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput);
  if (!reliefRangeValid(a) || max(abs(a.x), abs(a.y)) > 1e14) { return reliefRangeInvalid; }
  var lo = min(a.x * a.x, a.y * a.y);
  if (a.x <= 0.0 && a.y >= 0.0) { lo = 0.0; }
  let result = reliefRangePad(lo, max(a.x * a.x, a.y * a.y), 4u);
  if (!reliefRangeValid(result)) { return reliefRangeInvalid; }
  return vec2f(max(0.0, result.x), result.y);
}

fn reliefRangeSqrt(a: vec2f) -> vec2f {
  if (!reliefRangeValid(a) || a.x < 0.0) { return reliefRangeInvalid; }
  var lo = 0.0;
  var hi = 0.0;
  if (a.x >= reliefRangeMinNormal) { lo = sqrt(a.x); }
  if (a.y > 0.0) { hi = sqrt(max(a.y, reliefRangeMinNormal)); }
  let result = reliefRangePad(lo, hi, 16u);
  if (!reliefRangeValid(result)) { return reliefRangeInvalid; }
  return vec2f(max(0.0, result.x), result.y);
}

fn reliefRangeAtan2(y: vec2f, x: vec2f) -> vec2f {
  if (!reliefRangeValid(y) || !reliefRangeValid(x)) { return reliefRangeInvalid; }
  if (!(x.x > reliefRangeMinNormal)
    || !(y.x >= reliefRangeMinNormal || y.y <= -reliefRangeMinNormal)) { return reliefRangeInvalid; }
  let p = vec4f(atan2(y.x, x.x), atan2(y.x, x.y), atan2(y.y, x.x), atan2(y.y, x.y));
  // Empirical endpoint envelope, not a proof of interior or relaxed evaluation.
  return reliefRangePad(min(min(p.x, p.y), min(p.z, p.w)),
    max(max(p.x, p.y), max(p.z, p.w)), 16384u);
}

struct ReliefRangePosition { x:vec2f, y:vec2f, z:vec2f }
fn reliefRangeDot(p:ReliefRangePosition,v:vec3f)->vec2f {
 return reliefRangeAdd(reliefRangeAdd(reliefRangeMul(p.x,reliefRangeScalar(v.x)),
  reliefRangeMul(p.y,reliefRangeScalar(v.y))),reliefRangeMul(p.z,reliefRangeScalar(v.z)));
}
fn reliefRangePosition(ro:vec3f,rd:vec3f,t:vec2f)->ReliefRangePosition {
 return ReliefRangePosition(reliefRangeAdd(reliefRangeScalar(ro.x),reliefRangeMul(reliefRangeScalar(rd.x),t)),
  reliefRangeAdd(reliefRangeScalar(ro.y),reliefRangeMul(reliefRangeScalar(rd.y),t)),
  reliefRangeAdd(reliefRangeScalar(ro.z),reliefRangeMul(reliefRangeScalar(rd.z),t)));
}
fn reliefRangeCoordinate(frame:PointHeightFrame,p:ReliefRangePosition)->vec4f {
 let q=ReliefRangePosition(reliefRangeSub(p.x,reliefRangeScalar(frame.anchor.x)),
  reliefRangeSub(p.y,reliefRangeScalar(frame.anchor.y)),reliefRangeSub(p.z,reliefRangeScalar(frame.anchor.z)));
 let x=reliefRangeDot(q,frame.east.xyz); let y=reliefRangeDot(q,frame.north.xyz);
 let z=reliefRangeAdd(reliefRangeScalar(frame.anchor.w),reliefRangeDot(q,frame.up.xyz));
 let h=reliefRangeSub(reliefRangeMul(reliefRangeScalar(frame.projection.y),z),
  reliefRangeMul(reliefRangeScalar(frame.projection.x),y));
 if(!reliefRangeValid(h)||h.x<=0.0){return vec4f(-1e30,1e30,-1e30,1e30);}
 let correction=reliefRangeDiv(reliefRangeSquare(x),reliefRangeAdd(reliefRangeSqrt(
  reliefRangeAdd(reliefRangeSquare(h),reliefRangeSquare(x))),h));
 let longitude=reliefRangeAtan2(x,h);
 let latitude=reliefRangeAtan2(reliefRangeSub(y,reliefRangeMul(reliefRangeScalar(frame.projection.x),correction)),
  reliefRangeAdd(z,reliefRangeMul(reliefRangeScalar(frame.projection.y),correction)));
 let a=reliefRangeAdd(reliefRangeScalar(frame.grid.x),reliefRangeMul(longitude,reliefRangeScalar(frame.grid.z)));
 let b=reliefRangeAdd(reliefRangeScalar(frame.grid.y),reliefRangeMul(latitude,reliefRangeScalar(frame.grid.w)));
 if(!reliefRangeValid(a)||!reliefRangeValid(b)){return vec4f(-1e30,1e30,-1e30,1e30);}
 return vec4f(a,b);
}
fn reliefRangeAltitude(p:ReliefRangePosition)->vec2f {
 let up=normalize(uCamPos()-uBodyCenter());
 // Diagnostic envelope only: normalization uncertainty is widened independently.
 let u0=ReliefRangePosition(reliefRangePad(up.x,up.x,128u),reliefRangePad(up.y,up.y,128u),reliefRangePad(up.z,up.z,128u));
 let d=ReliefRangePosition(reliefRangeSub(p.x,reliefRangeScalar(uCamPos().x)),
  reliefRangeSub(p.y,reliefRangeScalar(uCamPos().y)),reliefRangeSub(p.z,reliefRangeScalar(uCamPos().z)));
 let vertical=reliefRangeAdd(reliefRangeAdd(reliefRangeMul(d.x,u0.x),reliefRangeMul(d.y,u0.y)),reliefRangeMul(d.z,u0.z));
 let tangent=ReliefRangePosition(reliefRangeSub(d.x,reliefRangeMul(u0.x,vertical)),
  reliefRangeSub(d.y,reliefRangeMul(u0.y,vertical)),reliefRangeSub(d.z,reliefRangeMul(u0.z,vertical)));
 let camH=reliefRangeAdd(reliefRangeScalar(uCameraHeight()),vertical);
 let tt=reliefRangeAdd(reliefRangeAdd(reliefRangeSquare(tangent.x),reliefRangeSquare(tangent.y)),reliefRangeSquare(tangent.z));
 let R=reliefRangeScalar(uGravityBodyRadius());
 return reliefRangeDiv(reliefRangeAdd(reliefRangeMul(camH,reliefRangeAdd(reliefRangeMul(reliefRangeScalar(2.0),R),camH)),tt),
  reliefRangeAdd(reliefRangeSqrt(reliefRangeAdd(reliefRangeSquare(reliefRangeAdd(R,camH)),tt)),R));
}
fn reliefProbeFinite(v:vec4f)->bool {
 return all((bitcast<vec4u>(v)&vec4u(0x7f800000u))!=vec4u(0x7f800000u));
}
struct RayCase {origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn checkMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&cases)){return;}
 let out=id.x*3u;
 results[out]=vec4f(-1e30,1e30,-1e30,1e30);
 results[out+1u]=vec4f(-1e30,1e30,-1e30,1e30);
 results[out+2u]=vec4f(0.0,0.0,0.0,1234.0);
 if(globalRelief[0]!=3.0){return;}
 let ro=cases[id.x].origin.xyz; let rd=cases[id.x].direction.xyz;
 let segment=cases[id.x].origin.w;
 let frame=globalReliefPointFrame();

 if(segment==0.0){ // Deliberately wrong, narrow-bound negative control.
  results[out]=vec4f(0.0);results[out+1u]=vec4f(0.0);results[out+2u]=vec4f(1.0,16.0,0.0,1234.0);return;
 }
 let p=reliefRangePosition(ro,rd,vec2f(0.0,segment));
 let coords=reliefRangeCoordinate(frame,p); let altitude=reliefRangeAltitude(p);
 if(!reliefRangeValid(coords.xy)||!reliefRangeValid(coords.zw)||!reliefRangeValid(altitude)){return;}
 let lower=floor(vec2f(coords.x,coords.z)); let upper=lower+vec2f(3.0);
 let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);
 // Strict weight-one core: neither coordinate nor blend boundaries may enter.
 if(any(lower<=vec2f(frame.up.w+0.125))||any(upper>=last-vec2f(frame.up.w+0.125))
  ||coords.y>=upper.x||coords.w>=upper.y){return;}
 let data=u32(globalRelief[u32(globalRelief[15])+2u]); let size=u32(frame.east.w);
 var lo=1e30;var hi=-1e30;
 for(var y=0u;y<4u;y++){for(var x=0u;x<4u;x++){
  let value=globalRelief[data+(u32(lower.y)+y)*size+u32(lower.x)+x];lo=min(lo,value);hi=max(hi,value);
 }}
 // Deliberately conservative empirical interpolation/weight-one mix allowance.
 let scale=max(abs(lo),abs(hi))+max(abs(globalRelief[4]),abs(globalRelief[5]));
 let error=scale*0.000004+1e-30;
 let field=reliefRangeSub(altitude,reliefRangePad(lo-error,hi+error,4u));
 if(!reliefRangeValid(field)){return;}
 results[out]=coords;results[out+1u]=vec4f(altitude,field);results[out+2u]=vec4f(1.0,16.0,0.0,1234.0);
}