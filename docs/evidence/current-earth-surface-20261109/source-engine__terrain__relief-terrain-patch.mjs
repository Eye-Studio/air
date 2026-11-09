/** Build the resident triangle surface from a relief sampler without host IO. */
export async function createReliefTerrainPatch({ apis, body, relief, lat, lon,
  halfExtent = 512, spacing = relief?.pointField ? 4 : 16, signal } = {}) {
  const heightGrid = apis?.EngineTerrainHeightGrid;
  const regional = apis?.EngineTerrainRegionalStream;
  const runtime = apis?.EngineTerrainRuntimePatch;
  if (!apis?.EngineWorld || typeof heightGrid?.createGeographicPatchAsync !== 'function'
    || typeof heightGrid?.encodeMeshBinary !== 'function'
    || typeof regional?.buildManifest !== 'function' || typeof runtime?.load !== 'function'
    || typeof relief?.sampleHeight !== 'function') {
    throw TypeError('Relief terrain patch requires world, height-grid, manifest, runtime and relief APIs');
  }
  if (signal !== undefined && typeof signal?.throwIfAborted !== 'function') {
    throw TypeError('Relief terrain patch requires an AbortSignal');
  }
  signal?.throwIfAborted();
  const factory = await heightGrid.createGeographicPatchAsync({
    world: apis.EngineWorld, body, lat, lon, halfExtent, spacing,
    verticalDatum: heightGrid.EGM2008_VERTICAL_DATUM,
    sampleHeight: (phi, lambda) => relief.sampleHeight(phi, lambda), signal,
  });
  signal?.throwIfAborted();
  const encoded = heightGrid.encodeMeshBinary(factory.mesh);
  const patch = runtime.load(regional.buildManifest(factory, encoded, body, heightGrid),
    encoded.buffer, { heightGrid });
  signal?.throwIfAborted();
  return patch;
}
