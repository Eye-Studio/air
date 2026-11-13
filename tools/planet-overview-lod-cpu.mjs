import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { preparePlanetOverviewLod } from '../engine/world/planet-overview-lod.mjs';
import { selectGeometryScreenLod } from '../engine/render/geometry-screen-lod.mjs';

export async function run(directory) {
  await mkdir(directory);
  const bytes = await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url)), scope = { window: {} };
  vm.runInNewContext(await readFile(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
  const relief = decodeGlobalRelief(bytes), start = performance.now();
  const prepared = preparePlanetOverviewLod({ world: scope.window.EngineWorld, relief, radius: 6371000 });
  const preparationMs = performance.now() - start;
  const cases = [6571000, 384400000].map(distance => ({ distance,
    result: selectGeometryScreenLod({ cameraBounds: { center: [0, 0, distance], radiusMeters: prepared.boundingRadiusMeters },
      projection: { width: 1000, height: 1000, scaleX: 2, scaleY: 2, nearMeters: .1 },
      levels: [prepared.level], referenceSource: relief }) }));
  const report = { sourceSHA256: createHash('sha256').update(bytes).digest('hex'), preparationMs,
    coverage: prepared.coverage, envelope: prepared.envelope, heights: prepared.heights,
    errorCertified: prepared.level.errorCertified, errorBoundMeters: prepared.level.errorBoundMeters,
    sourceModel: prepared.level.sourceModel, cases,
    scope: 'CPU base-field radial geometric certificate and representative screen-error admissions. Not GPU-v4, shader/raster/lighting equivalence, scene activation or FPS.' };
  await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' }); return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv[2]).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
