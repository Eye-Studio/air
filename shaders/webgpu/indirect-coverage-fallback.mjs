// Exact full-resolution fallback only. The owner supplies a view-local coverage
// buffer after reconstruction; only explicit holes (code 0) enter transport.
export function specializeIndirectCoverageFallback(stage) {
  if (stage.entryPoint !== 'indirectSkyClassifyMain') return stage;
  const namespace = 'indirectCoverageFallback';
  const reset = 'indirectSkyState.pixels[index].metadata = vec4u(0u);';
  if (stage.code.includes(namespace) || stage.code.split(reset).length !== 2
      || !stage.bindGroups?.[3]?.entries || stage.bindGroups[3].entries.some(e => e.binding === 5)
      || Object.hasOwn(stage.resources ?? {}, '3:5')) {
    throw Error('Indirect coverage fallback source/layout drift or double patch');
  }
  if (!Number.isInteger(stage.storageBuffers) || stage.storageBuffers < 0 || stage.storageBuffers + 1 > 8) {
    throw Error('Indirect coverage fallback storage buffer budget');
  }
  const gate = `${reset}
  let indirectCoverageFallbackPixel = indirectSkyTile.origin
    + vec2u(index % indirectSkyTile.size.x, index / indirectSkyTile.size.x);
  let indirectCoverageFallbackResolution = vec2u(uResolution());
  if (any(indirectCoverageFallbackPixel >= indirectCoverageFallbackResolution)) { return; }
  let indirectCoverageFallbackIndex = indirectCoverageFallbackPixel.y * u32(uResolution().x)
    + indirectCoverageFallbackPixel.x;
  if (indirectCoverageFallbackIndex >= arrayLength(&indirectCoverageFallbackMask)) { return; }
  if (indirectCoverageFallbackMask[indirectCoverageFallbackIndex] != 0u) { return; }`;
  const bindGroups = structuredClone(stage.bindGroups);
  bindGroups[3].entries.push({ binding: 5, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } });
  bindGroups[3].entries.sort((a, b) => a.binding - b.binding);
  return { ...stage,
    code: '@group(3) @binding(5) var<storage, read> indirectCoverageFallbackMask: array<u32>;\n'
      + stage.code.replace(reset, gate),
    bindGroups, resources: { ...stage.resources, '3:5': 'coverageMask' },
    storageBuffers: stage.storageBuffers + 1,
  };
}
