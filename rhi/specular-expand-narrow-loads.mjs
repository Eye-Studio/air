// Captured dry/single-point-v3 Expand entry only; not a source-factory rewrite.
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

function replaceExact(text, anchor, replacement, count) {
  const parts = text.split(anchor);
  if (parts.length !== count + 1) throw Error(`Unexpected Expand anchor count: ${anchor}`);
  return parts.join(replacement);
}

/** Narrow entry-buffer loads before traceScene; driver benefit is unmeasured. */
export function narrowSpecularExpandLoads(source) {
  if (typeof source !== 'string') throw TypeError('Specular Expand source must be a string');
  const start = source.indexOf('@compute');
  if (start < 0 || source.indexOf('@compute', start + 1) !== -1
      || source.split('fn specularMain(').length !== 2
      || source.slice(start) !== ENTRY) {
    throw Error('Unexpected captured Specular Expand entry shape');
  }
  const names = ['expandReflOrigin', 'expandReflDir', 'expandUseShaded'];
  if (names.some(name => source.includes(name))) throw Error('Narrow Expand local name collision');
  // Rewrite original uses before adding buffer expressions, which contain the same suffixes.
  let entry = replaceExact(ENTRY, 'base.reflOrigin', names[0], 2);
  entry = replaceExact(entry, 'base.reflDir', names[1], 2);
  entry = replaceExact(entry, 'base.useShaded', names[2], 1);
  entry = replaceExact(entry, '  let base = specularStageRecords[recordIndex].base;',
    '  let expandReflOrigin = specularStageRecords[recordIndex].base.reflOrigin;\n'
    + '  let expandReflDir = specularStageRecords[recordIndex].base.reflDir;\n'
    + '  let expandUseShaded = specularStageRecords[recordIndex].base.useShaded;', 1);
  return source.slice(0, start) + entry;
}
