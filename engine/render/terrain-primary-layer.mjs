import { createStaticWorldLayer } from './static-world-layer.mjs';
import { packRasterPrimaryFrame } from './raster-primary-material.mjs';

/** Present the SAME resident local triangle patch used by terrain queries.
 * UV/atlas ownership comes from the imagery provider, not a synthetic height plane.
 * This does not authorize removing scalar terrain outside or inside the patch. */
export async function createTerrainPrimaryLayer({ rhi, patch, uvs, colorURL, material,
  makeViewProjection, repeatTexture = false, signal } = {}) {
  if (typeof rhi?.uploadPrimaryMesh !== 'function' || !patch?.mesh || !patch.frame
      || typeof makeViewProjection !== 'function') throw TypeError('Resident patch, primary RHI and projection required');
  if (!(uvs instanceof Float32Array) || uvs.length !== patch.mesh.positions.length / 3 * 2
      || !uvs.every(Number.isFinite)) throw TypeError('Imagery UVs must match resident vertices');
  packRasterPrimaryFrame(new Float32Array(104), material);
  const immutableMaterial = Object.freeze({ roughness: material.roughness, emission: material.emission,
    reflectivity: material.reflectivity });
  const vector = v => ['x', 'y', 'z'].map(k => v[k]);
  const anchor = vector(patch.frame.origin), axes = ['east', 'up', 'south'].map(k => vector(patch.frame[k]));
  if(![anchor,...axes].every(v=>v.every(Number.isFinite)))throw TypeError('Finite terrain primary frame required');
  signal?.throwIfAborted();
  const handle = await rhi.uploadPrimaryMesh({ ...patch.mesh, uvs }, { colorURL, repeatTexture, planetMaterial: true });
  try {
    signal?.throwIfAborted();
    const layer = createStaticWorldLayer({ mesh: handle, anchor, axes, makeViewProjection });
    return {
      captureFrame() {
        const frame = layer.captureFrame();
        return { createForView(view, input) {
          return frame.createForView(view, input).map(draw => ({ ...draw, material: immutableMaterial }));
        }, commit: () => frame.commit(), discard: () => frame.discard() };
      },
      dispose: () => layer.dispose(),
    };
  } catch(error) {
    try {
      if(typeof rhi.releasePrimaryMesh!=='function')throw Error('RHI primary mesh retirement unavailable');
      await rhi.releasePrimaryMesh(handle);
    } catch(retirementError) {
      throw new AggregateError([error,retirementError],'Terrain primary setup failed before mesh retirement');
    }
    throw error;
  }
}
