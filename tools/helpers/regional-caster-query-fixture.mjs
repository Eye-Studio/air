import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../../engine/terrain/global-relief.mjs';
import { buildGeographicCasterMesh } from '../../engine/world/geographic-caster-mesh.mjs';
import { createStaticMeshQueryPacket } from '../../engine/render/static-mesh-query-packet.mjs';

/** Real base-DEM regional triangle fixture. No GPU or all-caster/planet-clear
 * certificate. External brute/GPU checks must establish the 64 expected hits.
 */
export async function buildRegionalCasterQueryFixture(reliefBytes) {
  if (!(reliefBytes instanceof Uint8Array)
    || (typeof SharedArrayBuffer !== 'undefined' && reliefBytes.buffer instanceof SharedArrayBuffer))
    throw TypeError('Unshared DEM bytes required');
  const bytes = Uint8Array.from(reliefBytes), relief = decodeGlobalRelief(bytes);
  const context = vm.createContext({ window: {}, Math, Float64Array, Float32Array, Uint32Array, Uint16Array });
  vm.runInContext(await readFile(new URL('../../engine/world.js', import.meta.url), 'utf8'), context,
    { filename: 'engine/world.js', timeout: 1000 });
  const regional = buildGeographicCasterMesh({ world: context.window.EngineWorld,
    sampleHeight: relief.sampleHeight, radius: 6371000, lat: 46.58, lon: 10.4,
    latitudeSpan: .5, longitudeSpan: .8, longitudeSegments: 64, latitudeSegments: 32 });
  const mesh = { ...regional.mesh, materialIndex: 0 };
  const packet = createStaticMeshQueryPacket([mesh]), rays = [], sampledTriangles = [];
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const cellX = 3 + i * 8, cellY = 2 + j * 4;
    const triangle = 2 * (cellY * 64 + cellX), centroid = [0, 0, 0];
    for (let v = 0; v < 3; v++) {
      const index = mesh.indices[triangle * 3 + v];
      for (let k = 0; k < 3; k++) centroid[k] += mesh.positions[index * 3 + k] / 3;
    }
    // In the local tangent frame, x=east, y=up, z=south. Centroids are
    // constructed from uploaded F32 vertices; ray inputs are F32 too.
    rays.push([Math.fround(centroid[0]), Math.fround(centroid[1] + 2000), Math.fround(centroid[2]),
      Math.fround(.001), 0, -1, 0, 4000]);
    sampledTriangles.push({ triangle, cellX, cellY, centroid });
  }
  return { packet, renderMeshes: [mesh], frame: regional.frame, rays, metadata: {
    ...regional.metadata,
    sourceSHA256: createHash('sha256').update(bytes).digest('hex'), sourceBytes: bytes.byteLength,
    sourceGrid: { width: relief.width, height: relief.height }, localBounds: regional.bounds,
    frame: regional.frame, sampledTriangles, rayCount: rays.length,
    intendedDistanceMeters: 2000, rayConstruction: 'F32 first-triangle centroid x/z, y+2000m; local -Y, max4000m',
    sourceCoverageCertified: false, canonicalV4Certified: false, gpuCertified: false, runtimeAdmitted: false,
    scope: 'Same prepared local F32 regional triangles for raster and BVH. Base DEM only; expected hits require independent checking. No continuous approximation/error bound, all-caster completeness, canonical-v4 equivalence, planetary clearance or performance claim.'
  } };
}
