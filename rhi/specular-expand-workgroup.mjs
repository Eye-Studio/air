// Isolated captured-source candidate, not a production shader-factory option.
const ENTRY = `@compute @workgroup_size(8, 8)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let base = specularStageRecords[recordIndex].base;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
    var leaf: SpecularContinuationLeaf;
    leaf.ro = base.reflOrigin;
    leaf.rd = base.reflDir;
    leaf.hit = h2;
    leaf.useShaded = base.useShaded;
    leaf.useApprox = 0.0;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
  specularStageRecords[recordIndex].leaf = leaf;
}
`;

/** Test 32-invocation scheduling/occupancy, not the rejected entry-load rewrite.
 * Caller must dispatch Expand ceil(tile.width/8) by ceil(tile.height/4).
 * No driver cause or performance benefit is established by this transform.
 */
export function expandWorkgroup32(source) {
  if (typeof source !== 'string') throw TypeError('Specular Expand source must be a string');
  const start = source.indexOf('@compute');
  const prefix = source.slice(0, start);
  // Require a completed preceding declaration, not an extra entry annotation.
  if (start < 0 || source.indexOf('@compute', start + 1) !== -1
      || source.split('fn specularMain(').length !== 2
      || (prefix.trim() && !/[;}]$/.test(prefix.trimEnd()))
      || source.slice(start) !== ENTRY) {
    throw Error('Unexpected captured Specular Expand entry shape');
  }
  return prefix + ENTRY.replace('@workgroup_size(8, 8)', '@workgroup_size(8, 4)');
}
