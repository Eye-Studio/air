import { createTerrainPrimaryLayer } from '../../engine/render/terrain-primary-layer.mjs';
import { createPlanetImageryUvs } from '../../engine/terrain/planet-imagery-uv.mjs';

/** Explicit QA activation only: retain scalar world and withdraw on residency change. */
export async function createTerrainPrimaryQa({ search, enabled, scene, rhi, patch, world, body, math, colorURL, signal }) {
  if (!enabled || !['earth', 'rocket'].includes(scene) || new URLSearchParams(search).get('terrainPrimary') !== '1') return null;
  if (!patch?.mesh) throw Error('Terrain primary QA requires one resident triangle patch');
  if (typeof colorURL !== 'string' || !colorURL) throw TypeError('Selected scene day-map URL required');
  const uvs = createPlanetImageryUvs({ patch, world, body });
  const layer = await createTerrainPrimaryLayer({ rhi, patch, uvs,
    colorURL, repeatTexture: true,
    material: { roughness: 1, reflectivity: .04, emission: 0 }, signal,
    makeViewProjection(view, fov, aspect) {
      return math.mat4ViewProjRayMatch(new Float32Array(16), view.camRight, view.camUp, view.camForward, fov, aspect, 1, .1, 1e7);
    } });
  let closed = false;
  return { captureFrame(currentPatch) {
    if (closed || currentPatch !== patch) return null;
    return layer.captureFrame();
  }, dispose() { if (!closed) { closed = true; layer.dispose(); } } };
}
window.EngineTerrainPrimaryQa = Object.freeze({ create: createTerrainPrimaryQa });
