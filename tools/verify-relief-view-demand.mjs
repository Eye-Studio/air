import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadGlobalRelief } from '../env/browser/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { createReliefViewRayQuery } from '../engine/terrain/relief-view-query.mjs';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';

/** Read-only reproduction with actual prepared ETOPO/GLO30, never cooks substitutes. */
export async function verifyReliefViewDemand({ measure = false } = {}) {
  const root = resolve(import.meta.dirname, '..'), radius = 6371000;
  const latitude = 27.9881, longitude = 86.925;
  const parent = await loadGlobalRelief({ radius, detail: { lat: latitude, lon: longitude },
    fetch: async url => {
      if (!url.startsWith('/assets/world/terrain/global/')) throw Error('Unexpected terrain source');
      return new Response(await readFile(resolve(root, '.' + url)));
    } });
  const base = resolve(root, 'assets/world/terrain/copernicus-dem-30m/regions/16/4270/992');
  const metadata = JSON.parse(await readFile(base + '.json', 'utf8'));
  const bytes = await readFile(base + '.bin');
  if (bytes.length !== metadata.bytes
    || createHash('sha256').update(bytes).digest('hex') !== metadata.sha256) throw Error('Point source integrity');
  const relief = createPointRelief(parent.relief, createPointHeightField(bytes, metadata), { radius });
  const scope = { window: {} };
  vm.runInNewContext(await readFile(resolve(root, 'engine/world.js'), 'utf8'), scope);
  const world = scope.window.EngineWorld, body = { radius, center: { x: 0, y: 0, z: 0 } };
  const frame = world.geographicFrame({ lat: latitude, lon: longitude, height: 12000 }, body);
  const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z },
    right: frame.east, up: frame.north };
  const outcomes = [];
  for (const maxSteps of [192, undefined]) {
    const query = createReliefViewRayQuery({ radius, relief, packet: relief.gpuPacket(radius),
      ...(maxSteps === undefined ? {} : { maxSteps }) });
    const bounds = world.surfaceViewFootprint(frame.origin, basis, body,
      { fovDegrees: 120, aspect: 1.3, surfaceRayQuery: query });
    outcomes.push({ policy: maxSteps ?? 'production-default', bounds, stats: query.stats() });
  }
  if (outcomes[0].bounds !== null || !outcomes[1].bounds || outcomes[1].stats.unresolved) {
    throw Error('Expected old budget failure and production-default footprint recovery');
  }
  const query = createReliefViewRayQuery({ radius, relief, packet: relief.gpuPacket(radius) });
  const interest = world.surfaceViewInterest(frame.origin, basis.forward, body, query);
  const pack = createStreamedDetailPack();
  let plan;
  try {
    plan = pack.plan(imageryWindowAt(interest.lat, interest.lon, 7), {
      latitude: interest.lat, longitude: interest.lon, height: interest.distance,
      footprintBounds: outcomes[1].bounds, allowDetail: true });
  } finally { pack.dispose(); }
  if (!plan?.streamed) throw Error('Recovered footprint must produce planetary photographic demand');
  const footprint = outcomes[1].bounds;
  for (const lat of [footprint.latMin, (footprint.latMin + footprint.latMax) / 2, footprint.latMax]) {
    for (const lon of [footprint.lonMin, (footprint.lonMin + footprint.lonMax) / 2, footprint.lonMax]) {
      if (!plan.tiles.some(({ tile }) => tile.zoom >= plan.zoom
        && lat >= tile.bounds.latMin && lat <= tile.bounds.latMax
        && lon >= tile.bounds.lonMin && lon <= tile.bounds.lonMax)) {
        throw Error('Fine photographic demand does not cover the recovered footprint');
      }
    }
  }
  let movingCpu = null;
  if (measure) {
    const timings = [], moving = createReliefViewRayQuery({ radius, relief, packet: relief.gpuPacket(radius) });
    for (let i = 0; i < 72; i++) {
      const position = { ...frame.origin, x: frame.origin.x + i * .1 };
      const start = performance.now();
      const bounds = world.surfaceViewFootprint(position, basis, body,
        { fovDegrees: 120, aspect: 1.3, surfaceRayQuery: moving });
      const elapsed = performance.now() - start;
      if (!bounds) throw Error('Moving actual-source footprint unresolved');
      if (i >= 8) timings.push(elapsed);
    }
    timings.sort((a, b) => a - b);
    movingCpu = { frames: timings.length, movementMetersPerFrame: .1,
      medianMs: timings[32], p95Ms: timings[60], stats: moving.stats(),
      scope: 'Node actual-field moving nine-ray CPU query only, not browser frame cost or FPS' };
  }
  return { scope: 'Actual planetary source/CPU demand, not browser GPU/public/FPS acceptance',
    latitude, longitude, height: 12000, fovDegrees: 120, aspect: 1.3,
    pointSha256: metadata.sha256, outcomes,
    photoDemand: { zoom: plan.zoom, coveredFootprintSamples: 9,
      keys: plan.tiles.map(item => item.tile.key) }, movingCpu };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await verifyReliefViewDemand({ measure: process.argv.includes('--measure') }), null, 2));
}
