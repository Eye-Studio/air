import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../../engine/terrain/global-relief.mjs';
import { createStaticMeshQueryPacket } from '../../engine/render/static-mesh-query-packet.mjs';

/** Far-only numeric query fixture. One query unit is explicitly1000metres;
 * the predicate's .001 cutoff is therefore1m, NOT a near-surface1mm query. */
export async function buildPlanetOverviewQueryFixture() {
  const { buildPlanetOverviewMesh } = await import('../../engine/world/planet-overview-mesh.mjs');
  const bytes = await readFile(new URL('../../assets/world/terrain/global/relief-10min.airdem', import.meta.url));
  const relief = decodeGlobalRelief(bytes), scope = { window: {} };
  vm.runInNewContext(await readFile(new URL('../../engine/world.js', import.meta.url), 'utf8'), scope);
  const overview = buildPlanetOverviewMesh({ world: scope.window.EngineWorld, radius: 6371000,
    sampleHeight: relief.sampleHeight, longitudeSegments: 128, latitudeSegments: 64, metersPerUnit: 1000 });
  const mesh = { ...overview.mesh, positions: Float32Array.from(overview.mesh.positions), materialIndex: 0 };
  const packet = createStaticMeshQueryPacket([mesh]), rays = [], authored = [];
  for (let i = 0; i < 64; i++) {
    const tri = (i * 251 + 17) % packet.triCount, t = packet.triangleOffset + tri * 16;
    const p = [0, 1, 2].map(k => (packet.data[t + k] + packet.data[t + 3 + k] + packet.data[t + 6 + k]) / 3);
    const length = Math.hypot(...p), up = p.map(v => v / length);
    rays.push([...p.map((v, k) => v + 200 * up[k]), .001, ...up.map(v => -v), 500]); authored.push(200);
  }
  rays.push([7000, 0, 0, .001, 0, 1, 0, 500]); authored.push(-1);
  rays.push([...rays[0].slice(0, 7), 100]); authored.push(-1);
  rays.push([7000, 0, 0, .001, 0, 0, 0, 500]); authored.push(null);
  return { packet, mesh, rays, authored, metadata: { ...overview.metadata,
    sourceSHA256: createHash('sha256').update(bytes).digest('hex'), queryMetersPerUnit: 1000,
    queryMinimumMeters: 1, authoredHitMeters: 200000,
    scope: 'Far-only overview triangle query. Numeric query distances scaled by1000m, no near-field/scalar equivalence, imagery loading, runtime activation or FPS acceptance.' } };
}
