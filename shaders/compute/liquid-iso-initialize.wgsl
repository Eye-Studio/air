// GPU-owned bracket/boundary and physical pose from the immutable candidate.
@group(0) @binding(0) var<uniform> liiSettings: array<vec4<u32>, 2>;
@group(0) @binding(1) var<storage, read> liiField: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> liiVolume: array<u32>;
@group(0) @binding(3) var<storage, read_write> liiPolicy: array<u32>;
@group(0) @binding(4) var<storage, read_write> liiState: array<u32>;

fn liiFinite(v: f32) -> bool {
  let b = bitcast<u32>(v) & 0x7fffffffu;
  return b == 0u || (b >= 0x00800000u && b < 0x7f800000u);
}
fn liiFail() { liiState[4] = 3u; liiState[6] = 1u; }
fn liiRow(index: u32, row: vec3<f32>, position: vec3<f32>) {
  liiVolume[12u+4u*index] = bitcast<u32>(row.x);
  liiVolume[13u+4u*index] = bitcast<u32>(row.y);
  liiVolume[14u+4u*index] = bitcast<u32>(row.z);
  liiVolume[15u+4u*index] = bitcast<u32>(-dot(row, position));
}

@compute @workgroup_size(1)
fn initializeLiquidIso() {
  if (arrayLength(&liiState) != 12u) { return; }
  for (var i = 0u; i < 12u; i++) { liiState[i] = 0u; }
  let d = liiSettings[0].xyz;
  let count = liiSettings[0].w;
  if (arrayLength(&liiVolume) != 28u || arrayLength(&liiPolicy) != 12u
      || any(d < vec3<u32>(2u)) || any(d > vec3<u32>(64u))
      || count != d.x*d.y*d.z || arrayLength(&liiField) != 8u+count
      || liiSettings[1].x == 0u || liiSettings[1].x > 32u
      || liiSettings[1].y == 0u || liiSettings[1].y > 8192u || liiSettings[1].w != 0u) { liiFail(); return; }
  if (any(liiField[0] != vec4<f32>(2.0, 1.0, f32(d.x), f32(d.y)))
      || liiField[1].x != f32(d.z) || any(liiField[1].zw != vec2<f32>(1.0, 0.0))
      || bitcast<u32>(liiField[3].w) != liiSettings[1].z
      || !liiFinite(liiField[3].w) || liiField[3].w <= 0.0
      || any(liiField[7] != vec4<f32>(0.0))) { liiFail(); return; }
  let p = liiField[4]; let q = liiField[5]; let clock = liiField[6];
  for (var k = 0u; k < 4u; k++) {
    if (!liiFinite(p[k]) || !liiFinite(q[k]) || !liiFinite(clock[k])) { liiFail(); return; }
  }
  if (any(abs(p.xyz) > vec3<f32>(4096.0)) || p.w != 0.0
      || abs(dot(q, q)-1.0) > 2.0e-5 || clock.x < 0.0 || any(clock.zw != vec2<f32>(0.0))) { liiFail(); return; }
  var boundary = -3.4028234663852886e38;
  var peak = boundary;
  for (var i = 0u; i < count; i++) {
    let node = liiField[8u+i];
    if (!liiFinite(node.x) || any(node.yzw != vec3<f32>(0.0))) { liiFail(); return; }
    peak = max(peak, node.x);
    let x = i % d.x; let y = (i/d.x) % d.y; let z = i/(d.x*d.y);
    if (x == 0u || y == 0u || z == 0u || x+1u == d.x || y+1u == d.y || z+1u == d.z) {
      boundary = max(boundary, node.x);
    }
  }
  let low = boundary * 0.5;
  if (!(boundary < 0.0) || !liiFinite(low) || !(low > boundary) || !(peak > low)) { liiFail(); return; }
  liiRow(0u, vec3<f32>(1.0-2.0*(q.y*q.y+q.z*q.z), 2.0*(q.x*q.y+q.z*q.w), 2.0*(q.x*q.z-q.y*q.w)), p.xyz);
  liiRow(1u, vec3<f32>(2.0*(q.x*q.y-q.z*q.w), 1.0-2.0*(q.x*q.x+q.z*q.z), 2.0*(q.y*q.z+q.x*q.w)), p.xyz);
  liiRow(2u, vec3<f32>(2.0*(q.x*q.z+q.y*q.w), 2.0*(q.y*q.z-q.x*q.w), 1.0-2.0*(q.x*q.x+q.y*q.y)), p.xyz);
  liiVolume[24] = bitcast<u32>(low);
  liiPolicy[8] = bitcast<u32>(boundary);
  liiState[0] = bitcast<u32>(low); liiState[1] = bitcast<u32>(peak); liiState[2] = bitcast<u32>(low);
}
