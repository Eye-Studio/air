
@group(0) @binding(0) var<storage, read> reliefLodWords: array<u32>;
fn reliefLodSample(uv: vec2f) -> vec2f {
  let available = arrayLength(&reliefLodWords);
  // Bit checks survive backend finite-math assumptions that can erase x!=x guards.
  if (available < 16u || any((bitcast<vec2u>(uv) & vec2u(0x7fffffffu)) >= vec2u(0x7f800000u))
    || any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec2f(0.0); }
  let w = reliefLodWords[2]; let h = reliefLodWords[3];
  if (reliefLodWords[0] != 0x444f4c41u || reliefLodWords[1] != 1u
    || w < 2u || w > 1025u || h < 2u || h > 1025u
    || reliefLodWords[4] != 16u || reliefLodWords[5] != w * h
    || reliefLodWords[6] > 15u || reliefLodWords[7] != 1u || available - 16u != w * h) { return vec2f(0.0); }
  let p = uv * vec2f(f32(w - 1u), f32(h - 1u));
  let cell = min(vec2u(floor(p)), vec2u(w - 2u, h - 2u));
  let f = p - vec2f(cell);
  let at = 16u + cell.y * w + cell.x;
  let a = bitcast<f32>(reliefLodWords[at]); let b = bitcast<f32>(reliefLodWords[at + 1u]);
  let c = bitcast<f32>(reliefLodWords[at + w]); let d = bitcast<f32>(reliefLodWords[at + w + 1u]);
  if (any((bitcast<vec4u>(vec4f(a,b,c,d)) & vec4u(0x7fffffffu)) >= vec4u(0x7f800000u))) { return vec2f(0.0); }
  let row0 = a * (1.0 - f.x) + b * f.x;
  let row1 = c * (1.0 - f.x) + d * f.x;
  let result = row0 * (1.0 - f.y) + row1 * f.y;
  if ((bitcast<u32>(result) & 0x7fffffffu) >= 0x7f800000u) { return vec2f(0.0); }
  return vec2f(result, 1.0);
}

@group(0) @binding(1) var<storage, read> lodQueries: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> lodOutput: array<vec2f>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&lodQueries)) { return; }
  lodOutput[id.x] = reliefLodSample(lodQueries[id.x]);
}
