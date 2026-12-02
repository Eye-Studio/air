import assert from 'node:assert/strict';

// Pinned normalized SHA for shaders/webgpu/ray-glass-transport-builder.js at c2160be0.
export const baselineSHA256 = '2522208567fe9506beb178b523a687a256b8885bde702b0114f140f61442e317';

// Sparse inverse for the default-off reconstructLeaf builder delta (reviewed a12143cba).
const reconstructLeafSignature = {
  after: 'function compactOpaqueGlassTransport(graph, { reconstructLeaf = false } = {}) {',
  before: 'function compactOpaqueGlassTransport(graph) {',
};
const reconstructLeafParentFields = {
  after: `    ...(reconstructLeaf ? [{ name: 'hit', type: 'Hit' }, { name: 'color', type: 'vec3f' }]
      : [{ name: 'leaf', type: 'GlassContinuationLeaf' }]),`,
  before: `    { name: 'leaf', type: 'GlassContinuationLeaf' },`,
};
const reconstructLeafExpandTail = {
  after: `\${reconstructLeaf ? '' : opaqueLeafInit}    glassStageRecords[recordIndex].parents[legIndex].pathDist = dist;
    glassStageRecords[recordIndex].parents[legIndex].skipAtm = skipAtm;
    glassStageRecords[recordIndex].parents[legIndex].\${reconstructLeaf ? 'hit = resolved' : 'leaf = leaf'};`,
  before: `\${opaqueLeafInit}    glassStageRecords[recordIndex].parents[legIndex].pathDist = dist;
    glassStageRecords[recordIndex].parents[legIndex].skipAtm = skipAtm;
    glassStageRecords[recordIndex].parents[legIndex].leaf = leaf;`,
};
const reconstructLeafPostCompose = {
  after: `    if (reconstructLeaf) {
      if (i === 2 || i === 3) {
        const load = '  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaf;';
        splitContinuationOnce(next, load);
        next = next.replace(load, \`  let leg = glassStageRecords[recordIndex].base.legs[legIndex];
  var leaf: GlassContinuationLeaf;
  leaf.ro = leg.ro;
  leaf.rd = leg.rd;
  leaf.fullShade = leg.fullShade;
  leaf.useShaded = leg.useShaded;
  leaf.hit = glassStageRecords[recordIndex].parents[legIndex].hit;\${i === 3 ? '\\n  leaf.color = glassStageRecords[recordIndex].parents[legIndex].color;' : ''}\`);
      }
      next = next.replaceAll('parents[legIndex].leaf.', 'parents[legIndex].');
    }
`,
  before: '',
};

// Exact indexed-storage candidate markers in generated dry glassMain templates.
export const indexedMarkers = {
  oldBase: '  let base = glassStageRecords[recordIndex].base;',
  newCount: '  let legCount = u32(glassStageRecords[recordIndex].base.legCount);',
  oldLoop: 'legIndex < u32(base.legCount)',
  newLoop: 'legIndex < legCount',
  oldLoad: '    let leg = base.legs[legIndex];',
  newLoad: '    let leg = glassStageRecords[recordIndex].base.legs[legIndex];',
  oldGuard: 'if (legIndex >= u32(base.legCount)) { return; }',
  newGuard: 'if (legIndex >= legCount) { return; }',
};

export function replaceExact(source, before, after, count = 1) {
  assert.equal(source.split(before).length - 1, count, `exact marker count: ${before}`);
  return source.split(before).join(after);
}

export function invertReconstructLeafBuilder(source) {
  let next = replaceExact(source, reconstructLeafSignature.after, reconstructLeafSignature.before);
  next = replaceExact(next, reconstructLeafParentFields.after, reconstructLeafParentFields.before);
  next = replaceExact(next, '    vec3f: { size: 12, alignment: 16 },\n    Hit: graph.manifest.layouts.Hit,',
    '    Hit: graph.manifest.layouts.Hit,');
  next = replaceExact(next, reconstructLeafExpandTail.after, reconstructLeafExpandTail.before);
  return replaceExact(next, reconstructLeafPostCompose.after, reconstructLeafPostCompose.before);
}

export function invertIndexedStorageBuilder(source) {
  let next = replaceExact(source, indexedMarkers.newCount, indexedMarkers.oldBase, 2);
  next = replaceExact(next, indexedMarkers.newLoop, indexedMarkers.oldLoop);
  next = replaceExact(next, indexedMarkers.newLoad, indexedMarkers.oldLoad);
  return replaceExact(next, indexedMarkers.newGuard, indexedMarkers.oldGuard);
}

export function reconstructBaselineBuilderSource(currentSource) {
  const normalized = currentSource.replace(/\r\n/g, '\n');
  return invertIndexedStorageBuilder(invertReconstructLeafBuilder(normalized));
}

export function expectedIndexedMain(original, file) {
  let expected = replaceExact(original, indexedMarkers.oldBase, indexedMarkers.newCount);
  if (file === 'glass-expand.wgsl') {
    expected = replaceExact(expected, indexedMarkers.oldLoop, indexedMarkers.newLoop);
    return replaceExact(expected, indexedMarkers.oldLoad, indexedMarkers.newLoad);
  }
  return replaceExact(expected, indexedMarkers.oldGuard, indexedMarkers.newGuard);
}
