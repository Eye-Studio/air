import assert from 'node:assert/strict';
const compact = source => source.replace(/\s+/g, '');
const tails = {
  glass: [
`  if (gid.z >= 12u) { return; }
  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }
  let base = glassStageRecords[recordIndex].base;
  let legIndex = gid.z / 4u;
  let leafIndex = gid.z % 4u;
  if (legIndex >= u32(base.legCount)) { return; }
  let waterMode = glassStageRecords[recordIndex].parents[legIndex].waterMode > 0.5;
  let count = select(1u, u32(glassStageRecords[recordIndex].parents[legIndex].rayCount) * 2u, waterMode);
  if (leafIndex >= count) { return; }
  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex];
  glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex].color = continuationLight(leaf, waterMode);`,
`  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }
  let base = glassStageRecords[recordIndex].base;
  for (var legIndex = 0u; legIndex < u32(base.legCount); legIndex++) {
    let waterMode = glassStageRecords[recordIndex].parents[legIndex].waterMode > 0.5;
    let count = select(1u, u32(glassStageRecords[recordIndex].parents[legIndex].rayCount) * 2u, waterMode);
    for (var leafIndex = 0u; leafIndex < count; leafIndex++) {
      let leaf = glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex];
      glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex].color = continuationLight(leaf, waterMode);
    }
  }`],
  specular: [
`  if (gid.z >= 4u) { return; }
  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let waterMode = specularStageRecords[recordIndex].parent.waterMode > 0.5;
  let leafCount = select(1u, u32(specularStageRecords[recordIndex].parent.rayCount) * 2u, waterMode);
  let leafIndex = gid.z;
  if (leafIndex >= leafCount) { return; }
  let leaf = specularStageRecords[recordIndex].parent.leaves[leafIndex];
  specularStageRecords[recordIndex].parent.leaves[leafIndex].color = specularLightLeaf(leaf, waterMode);`,
`  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let waterMode = specularStageRecords[recordIndex].parent.waterMode > 0.5;
  let leafCount = select(1u, u32(specularStageRecords[recordIndex].parent.rayCount) * 2u, waterMode);
  for (var leafIndex = 0u; leafIndex < leafCount; leafIndex++) {
    let leaf = specularStageRecords[recordIndex].parent.leaves[leafIndex];
    specularStageRecords[recordIndex].parent.leaves[leafIndex].color = specularLightLeaf(leaf, waterMode);
  }`],
};

// Keep frozen pre-lane hashes; accept only this exact independently tested edit.
export function restoreLeafLightingHistory(source, kind, minified = false) {
  assert.ok(tails[kind], 'known lighting family');
  const [current, original] = tails[kind].map(text => minified ? compact(text) : text);
  assert.equal(source.split(current).length, 2, 'one exact leaf-dispatch body');
  return source.replace(current, original);
}
