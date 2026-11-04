// Diagnostic-only transform of captured frame217 Expand; not a production bank.
const ENTRY = '@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';
const HELPER = 'fn airReceiverOriginalMain(gid: vec3u) {';

function fnv1a32(source) {
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619) >>> 0;
  return hash;
}

/** Host must require capacity === capture.capacity >= every tile's pixel count.
 * Encode Prepare -> reset -> scan -> finalize -> indirect Expand per tile, before
 * scratch reuse. Scan -> glassTilePixel -> proPixelCoord -> uResolution /
 * uEyeOffsetX requires the scene uniform at group0 binding0 (not empty group0).
 * Helpers otherwise need only hit0, scratch/tile and group3; no scene storage.
 * Expand does not use binding2, so its layout excludes the indirect-arg buffer.
 */
export function createSpecularReceiverQueue(source, { capacity } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 0xffffffff) {
    throw RangeError('Receiver queue capacity must be a positive u32');
  }
  if (typeof source !== 'string') throw TypeError('Captured Expand source must be a string');
  if (/@group\s*\(\s*3\s*\)/.test(source) || /\bairReceiver\w*/.test(source)) {
    throw Error('Existing group3 or receiver queue transform');
  }
  // Accidental-drift pin, not authentication; tests independently pin SHA256.
  if (source.length !== 109764 || fnv1a32(source) !== 2274957735
      || source.split(ENTRY).length !== 2 || source.match(/@compute\b/g)?.length !== 1
      || source.match(/\bfn specularMain\b/g)?.length !== 1) {
    throw Error('Original frame217 Specular Expand source drift');
  }
  const declarations = `
@group(3) @binding(0) var<storage, read_write> airReceiverMeta: array<atomic<u32>, 4>;
@group(3) @binding(1) var<storage, read_write> airReceiverQueue: array<vec2u>;
@group(3) @binding(2) var<storage, read_write> airReceiverArgs: array<u32, 3>;
var<workgroup> airReceiverPrefix: array<u32, 64>;
var<workgroup> airReceiverBase: u32;
`;
  const entries = `
@compute @workgroup_size(1)
fn airReceiverReset() {
  atomicStore(&airReceiverMeta[0], 0u);
  atomicStore(&airReceiverMeta[1], 0u);
  airReceiverArgs[0] = 0u;
  airReceiverArgs[1] = 0u;
  airReceiverArgs[2] = 0u;
}

@compute @workgroup_size(8, 8)
fn airReceiverScan(@builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  let recordIndex = glassTileRecordIndex(gid);
  var eligible = false;
  if (gid.z == 0u && gid.x < glassTile.extent.x && gid.y < glassTile.extent.y
      && u32(pixel.x) < dims.x && u32(pixel.y) < dims.y
      && recordIndex < arrayLength(&specularStageRecords)) {
    eligible = !(specularStageRecords[recordIndex].isSpecular < 0.5
      || specularStageRecords[recordIndex].base.applyReflection < 0.5);
  }
  airReceiverPrefix[lane] = select(0u, 1u, eligible);
  workgroupBarrier();
  // Uniform inclusive prefix: reads finish before any lane overwrites a value.
  for (var offset = 1u; offset < 64u; offset *= 2u) {
    var preceding = 0u;
    if (lane >= offset) { preceding = airReceiverPrefix[lane - offset]; }
    workgroupBarrier();
    airReceiverPrefix[lane] += preceding;
    workgroupBarrier();
  }
  if (lane == 0u) {
    let total = airReceiverPrefix[63];
    airReceiverBase = atomicAdd(&airReceiverMeta[0], total);
    if (airReceiverBase + total > ${capacity}u) {
      atomicStore(&airReceiverMeta[1], 1u);
    }
  }
  workgroupBarrier();
  if (eligible) {
    let index = airReceiverBase + airReceiverPrefix[lane] - 1u;
    if (index < ${capacity}u) { airReceiverQueue[index] = gid.xy; }
  }
}

@compute @workgroup_size(1)
fn airReceiverFinalize() {
  var count = atomicLoad(&airReceiverMeta[0]);
  if (atomicLoad(&airReceiverMeta[1]) != 0u) {
    count = glassTile.extent.x * glassTile.extent.y;
  }
  airReceiverArgs[0] = count / 64u + select(0u, 1u, count % 64u != 0u);
  airReceiverArgs[1] = 1u;
  airReceiverArgs[2] = 1u;
}

@compute @workgroup_size(64, 1)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.y != 0u || gid.z != 0u) { return; }
  let index = gid.x;
  var original: vec2u;
  if (atomicLoad(&airReceiverMeta[1]) != 0u) {
    let count = glassTile.extent.x * glassTile.extent.y;
    if (index >= count) { return; }
    original = vec2u(index % glassTile.extent.x, index / glassTile.extent.x);
  } else {
    if (index >= atomicLoad(&airReceiverMeta[0]) || index >= ${capacity}u) { return; }
    original = airReceiverQueue[index];
  }
  airReceiverOriginalMain(vec3u(original, 0u));
}
`;
  return {
    code: declarations + source.replace(ENTRY, HELPER) + entries,
    capacity, queueBytes: capacity * 8, metadataBytes: 16, indirectBytes: 12,
    resetEntryPoint: 'airReceiverReset', scanEntryPoint: 'airReceiverScan',
    finalizeEntryPoint: 'airReceiverFinalize',
  };
}
