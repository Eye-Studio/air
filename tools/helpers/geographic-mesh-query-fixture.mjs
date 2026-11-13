import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../../engine/terrain/global-relief.mjs';
import { createRebasedStaticMeshQuery } from '../../engine/render/rebased-static-mesh-query.mjs';

/** CPU diagnostic triangle fixture, not a canonical-v4 field or planet-clear certificate. */
export async function buildGeographicMeshQueryFixture(reliefBytes) {
  if (!(reliefBytes instanceof Uint8Array)
    || (typeof SharedArrayBuffer !== 'undefined' && reliefBytes.buffer instanceof SharedArrayBuffer))
    throw TypeError('Unshared relief bytes required');
  // Decoder admits size/header first and owns its height snapshot. Finish all
  // raw-byte reads before the first await; no duplicate full DEM copy is needed.
  const relief = decodeGlobalRelief(reliefBytes);
  const sourceBytes = reliefBytes.byteLength;
  const sourceSHA256 = createHash('sha256').update(reliefBytes).digest('hex');
  const scope = vm.createContext({ window: {}, Math, Float64Array, Float32Array,
    Uint32Array, Uint16Array, Uint8Array });
  for (const file of ['world', 'terrain/height-grid']) {
    vm.runInContext(await readFile(new URL(`../../engine/${file}.js`, import.meta.url), 'utf8'), scope);
  }
  const T = scope.window.EngineTerrainHeightGrid;
  const world = scope.window.EngineWorld;
  const patch = T.createGeographicPatch({ world: scope.window.EngineWorld,
    body: { center: { x: 1e12, y: -1e12, z: 1e12 }, radius: 6371000, geodeticModel: 'sphere' },
    lat: 46.58, lon: 10.4, halfExtent: 128, spacing: 16,
    verticalDatum: T.EGM2008_VERTICAL_DATUM, sampleHeight: relief.sampleHeight });
  const xyz = v => [v.x, v.y, v.z];
  const axes = [xyz(patch.frame.east), xyz(patch.frame.up), xyz(patch.frame.north).map(v => -v)];
  const origin = xyz(patch.frame.origin);
  const uvs = new Float32Array(patch.mesh.vertexCount * 2);
  for (let i = 0; i < patch.mesh.vertexCount; i++) {
    uvs[i * 2] = (patch.mesh.positions[i * 3] + 128) / 256;
    uvs[i * 2 + 1] = (patch.mesh.positions[i * 3 + 2] + 128) / 256;
  }
  const rebased = createRebasedStaticMeshQuery({ anchor: origin, queryOrigin: origin, axes,
    meshes: [{ ...patch.mesh, uvs, materialIndex: 0 }] });
  const rotate = local => [0, 1, 2].map(k => Math.fround(
    axes[0][k] * local[0] + axes[1][k] * local[1] + axes[2][k] * local[2]));
  const down = rotate([0, -1, 0]);
  const rays = [], authoredDistances = [];
  const body0 = { center: { x: 0, y: 0, z: 0 }, radius: 6371000, geodeticModel: 'sphere' };
  const frame0 = world.geographicFrame({ lat: 46.58, lon: 10.4,
    height: patch.descriptor.anchorHeight }, body0);
  let maxSampledGridMeshHeightDifferenceMeters = 0, maxSampledBaseHeightResidualMeters = 0;
  const ray = (x, y, z, direction, tMax, expected) => {
    rays.push([...rotate([x, y, z]), Math.fround(.001), ...direction, tMax]);
    authoredDistances.push(expected);
  };
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const x = -119 + i * 32, z = -117 + j * 32;
    const height = patch.sampleMeshHeight(x, z);
    maxSampledGridMeshHeightDifferenceMeters = Math.max(maxSampledGridMeshHeightDifferenceMeters,
      Math.abs(height - patch.sampleHeight(x, z)));
    const point = {};
    for (const axis of ['x', 'y', 'z']) point[axis] = frame0.origin[axis]
      + x * frame0.east[axis] + height * frame0.up[axis] - z * frame0.north[axis];
    const geo = world.worldToGeodetic(point, body0);
    maxSampledBaseHeightResidualMeters = Math.max(maxSampledBaseHeightResidualMeters,
      Math.abs(geo.height - relief.sampleHeight(geo.lat, geo.lon)));
    ray(x, height + 20, z, down, 40, 20);
  }
  const height = patch.sampleMeshHeight(0, 0);
  ray(256, height + 20, 0, down, 40, -1);
  ray(0, height + 20, 0, rotate([0, 1, 0]), 40, -1);
  ray(0, height + 20, 0, down, 10, -1);
  ray(0, height + 20, 0, [0, 0, 0], 40, null);
  return { packet: rebased.packet, renderMeshes: rebased.meshes, frame: rebased.frame,
    rays, authoredDistances, metadata: {
    sourceSHA256, sourceBytes,
    sourceGrid: { width: relief.width, height: relief.height },
    geographic: { lat: 46.58, lon: 10.4, halfExtent: 128, spacing: 16, radius: 6371000 },
    frame: rebased.frame, verticalDatum: { ...patch.verticalDatum }, anchorHeight: patch.descriptor.anchorHeight,
    grid: { cells: patch.grid.cells, count: patch.grid.count,
      vertexCount: patch.mesh.vertexCount, triangleCount: patch.mesh.triangleCount },
    maxSampledGridMeshHeightDifferenceMeters, maxSampledBaseHeightResidualMeters,
    maxObservedComponentRoundingMeters: rebased.maxObservedComponentRoundingMeters,
    rayRoles: [...Array(64).fill('interior-hit'), 'outside-footprint', 'upward', 'truncated', 'invalid-direction'],
    scope: 'Initial render/query snapshot consistency only, not GPU/raster proof. Diagnostic tile-local UVs, not photographic UVs. Grid/mesh difference is consistency only. Base DEM residual is observed at 64 CPU body-relative points, not a continuous canonical-v4 or F64 error certificate. Tile miss is not planet clear.'
  } };
}
