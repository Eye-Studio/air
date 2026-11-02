import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createPlanetScreenErrorPlan } from '../engine/terrain/planet-screen-error.mjs';
import { preparePlanetSectorHeightBounds } from '../engine/terrain/planet-sector-height-bounds.mjs';

const [assetRoot, output, mode, ...extra] = process.argv.slice(2);
if (!assetRoot || !output || extra.length || mode!==undefined&&mode!=='--interpolation') throw Error('Expected existing asset root and new report [--interpolation]');
const input = await loadPlanetMeshFixtureField({ assetRoot });
if (input.source.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Actual source identity');
const source = prepareGeographicSectorHeightBounds({ snapshot: snapshotMeshReliefSource(input.relief, { radius: input.source.radius }), generation: input.source.packetSha256,interpolationError:mode==='--interpolation' });
const baseline = preparePlanetSectorHeightBounds(input.relief.gpuPacket(input.source.radius), { radius: input.source.radius, generation: input.source.packetSha256 });
const cases = [];
for (const [latitude, longitude] of [[0, 0], [27.9881, 86.925]]) {
  const phi = latitude * Math.PI / 180, lambda = longitude * Math.PI / 180, r = source.radius + 200000;
  const up = [Math.cos(phi) * Math.sin(lambda), Math.sin(phi), Math.cos(phi) * Math.cos(lambda)];
  const view = { position: Object.fromEntries(['x', 'y', 'z'].map((k, j) => [k, up[j] * r])),
    forward: Object.fromEntries(['x', 'y', 'z'].map((k, j) => [k, -up[j]])), width: 1280, height: 720, verticalFovDegrees: 60 };
  const started = performance.now();
  let baselineOutcome = 'planned';
  try { createPlanetScreenErrorPlan({ source: baseline, views: [view] }); }
  catch (error) {
    if (!(error instanceof RangeError) || !/budget/.test(error.message)) throw error;
    baselineOutcome = 'canonical-fallback-required';
  }
  try {
    const selected = createPlanetScreenErrorPlan({ source, views: [view] });
    cases.push({ latitude, longitude, baselineOutcome, outcome: 'planned', leaves: selected.plan.cells.length, maximumPixelError: selected.maximumPixelError,
      sourceQueries: selected.sourceQueries, occludedLeaves: selected.assessments.filter(a => a.perView.every(v => v.occludedByBody)).length,
      milliseconds: performance.now() - started });
  } catch (error) {
    if (!(error instanceof RangeError) || !/budget/.test(error.message)) throw error;
    cases.push({ latitude, longitude, baselineOutcome, outcome: 'canonical-fallback-required', reason: error.message, milliseconds: performance.now() - started });
  }
}
const report = { source: input.source, interpolationError:mode==='--interpolation', cases, limits: { pixelError: .75, maxLeaves: 512, cells: 16 },
  gpuAdmitted: false, runtimeEnabled: false, scope: 'CPU geographic-source projected-error planning, not GPU world/root/normal/physics or FPS acceptance' };
await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
