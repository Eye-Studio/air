import { createSourceAlignedPlanetMesh } from '../../engine/terrain/source-aligned-planet-mesh.mjs';

// One synchronous cook at a time, but never on the page/render thread. The
// requesting owner retires obsolete results; no worker-side GPU or world state.
self.addEventListener('message', event => {
  const { id, request } = event.data ?? {};
  if (!Number.isSafeInteger(id) || id < 1) return;
  try {
    const mesh = createSourceAlignedPlanetMesh(request);
    self.postMessage({ id, mesh }, [mesh.positions.buffer, mesh.indices.buffer, mesh.sourceCoordinates.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
});
