// Workload measurement only: these counts never authorize omitting transport.
export function createSpecularSkyDemandWGSL(graph) {
  const m = graph?.manifest;
  if (m?.primaryWater !== false || m.recordType !== 'SpecularCompactPixel'
      || m.bytesPerPixel !== 384 || m.tileABI?.bytes !== 16)
    throw TypeError('Sky demand requires compact dry tiled Specular');
  const field = (type, name, expected) => {
    const layout = m.layouts?.[type];
    const member = layout?.members?.find(item => item.name === name);
    if (!member || member.offset !== expected) throw Error('Sky demand layout changed: ' + type + '.' + name);
    return member.offset;
  };
  const base = field('SpecularCompactPixel', 'base', 16);
  const leaf = field('SpecularCompactPixel', 'leaf', 208);
  const active = field('SpecularCompactPixel', 'isSpecular', 0) / 4;
  const apply = (base + field('SpecularStageBase', 'applyReflection', 0)) / 4;
  const hit = leaf + field('SpecularContinuationLeaf', 'hit', 32);
  const distance = (hit + field('Hit', 't', 0)) / 4;
  const source = graph.files?.['specular-solar-lighting.wgsl'];
  if (typeof source !== 'string'
      || !source.includes('if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }')
      || !source.includes('specularStageRecords[recordIndex].base.applyReflection < 0.5'))
    throw Error('Sky demand solar eligibility changed');
  return `
struct Scan { count: u32, }
struct Totals {
  pixels: atomic<u32>, eligible: atomic<u32>, sky: atomic<u32>, invalid: atomic<u32>,
}
@group(0) @binding(0) var<uniform> scan: Scan;
@group(0) @binding(1) var<storage, read> records: array<u32>;
@group(0) @binding(2) var<storage, read_write> totals: Totals;
var<workgroup> partial: array<vec4u, 64>;
fn finiteDemandValue(v: f32) -> bool { return abs(v) <= 3.402823466e38; }
@compute @workgroup_size(64)
fn skyDemandMain(@builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  var result = vec4u(0u);
  if (gid.x < scan.count) {
    result.x = 1u;
    let offset = gid.x * 96u;
    if (offset + 96u <= arrayLength(&records)) {
      let reflectionActive = bitcast<f32>(records[offset + ${active}u]);
      if (!finiteDemandValue(reflectionActive)) {
        result.w = 1u;
      } else if (!(reflectionActive < 0.5)) {
        let apply = bitcast<f32>(records[offset + ${apply}u]);
        if (!finiteDemandValue(apply)) { result.w = 1u; }
        else if (!(apply < 0.5)) {
          result.y = 1u;
          let distance = bitcast<f32>(records[offset + ${distance}u]);
          if (!finiteDemandValue(distance)) { result.w = 1u; }
          else { result.z = select(0u, 1u, distance < 0.0); }
        }
      }
    } else { result.w = 1u; }
  }
  partial[lane] = result;
  workgroupBarrier();
  for (var step = 32u; step > 0u; step = step / 2u) {
    if (lane < step) { partial[lane] += partial[lane + step]; }
    workgroupBarrier();
  }
  if (lane == 0u) {
    atomicAdd(&totals.pixels, partial[0].x);
    atomicAdd(&totals.eligible, partial[0].y);
    atomicAdd(&totals.sky, partial[0].z);
    atomicAdd(&totals.invalid, partial[0].w);
  }
}`;
}

export function decodeSkyConsumerDemand(words, expectedPixels) {
  if (!(words instanceof Uint32Array) || words.length !== 4
      || !Number.isSafeInteger(expectedPixels) || expectedPixels < 1 || expectedPixels > 0xffffffff)
    throw TypeError('Sky demand report shape');
  const [pixels, eligible, sky, invalid] = words;
  if (pixels !== expectedPixels || eligible > pixels || sky > eligible || invalid !== 0)
    throw Error('Incomplete or invalid sky consumer demand');
  return Object.freeze({ pixels, eligible, sky, surface: eligible - sky });
}

export function createPrimarySkyDemandWGSL() {
  return `
struct Scan { count: u32, width: u32, offsetX: u32, pad: u32, }
struct Totals {
  pixels: atomic<u32>, eligible: atomic<u32>, sky: atomic<u32>, invalid: atomic<u32>,
}
@group(0) @binding(0) var<uniform> scan: Scan;
@group(0) @binding(1) var hits: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> totals: Totals;
var<workgroup> partial: array<vec4u, 64>;
@compute @workgroup_size(64)
fn skyDemandMain(@builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  var result = vec4u(0u);
  if (gid.x < scan.count) {
    result.x = 1u;
    let pixel = vec2u(gid.x % max(scan.width, 1u) + scan.offsetX, gid.x / max(scan.width, 1u));
    if (scan.width > 0u && all(pixel < textureDimensions(hits))) {
      result.y = 1u;
      let distance = textureLoad(hits, vec2i(pixel), 0).w;
      if (!(abs(distance) <= 3.402823466e38)) { result.w = 1u; }
      else { result.z = select(0u, 1u, distance < 0.0); }
    } else { result.w = 1u; }
  }
  partial[lane] = result;
  workgroupBarrier();
  for (var step = 32u; step > 0u; step = step / 2u) {
    if (lane < step) { partial[lane] += partial[lane + step]; }
    workgroupBarrier();
  }
  if (lane == 0u) {
    atomicAdd(&totals.pixels, partial[0].x);
    atomicAdd(&totals.eligible, partial[0].y);
    atomicAdd(&totals.sky, partial[0].z);
    atomicAdd(&totals.invalid, partial[0].w);
  }
}`;
}
