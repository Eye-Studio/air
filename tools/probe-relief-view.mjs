import { loadGlobalRelief } from '../engine/terrain/planet-relief-stream.mjs';
import { createReliefViewRayQuery } from '../engine/terrain/relief-view-query.mjs';
import { selectImageryProvider } from '../engine/world/imagery-provider-policy.mjs';
import { planDetailImageryDemand } from '../engine/world/detail-imagery-demand.mjs';
import { composeReliefInterests } from '../engine/terrain/relief-interests.mjs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Explicit diagnostic; never starts a server/browser or modifies permanent assets.
const base = new URL(process.argv[2] || 'https://localhost:4173/');
const coordinates = process.argv.slice(3).map(Number);
const [lat, lon, clearance, primaryLat, primaryLon] = coordinates;
if (base.protocol !== 'https:' || ![lat, lon, clearance].every(Number.isFinite)
  || Math.abs(lat) > 84 || clearance < 1 || clearance > 20000
  || ![3, 5].includes(coordinates.length) || coordinates.length === 5
    && (![primaryLat, primaryLon].every(Number.isFinite) || Math.abs(primaryLat) > 84)) {
  throw Error('Usage: node --use-system-ca tools/probe-relief-view.mjs https://host/ latitude longitude clearance-metres [actor-lat actor-lon]');
}
const scope = { window: {} };
vm.runInNewContext(await readFile(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const world = scope.window.EngineWorld, radius = 6371000;
const body = { radius, center: { x: 0, y: 0, z: 0 } };
const load = (lat, lon) => loadGlobalRelief({ radius, detail: { lat, lon, point: true },
  signal: AbortSignal.timeout(60000), fetch: (url, options) => fetch(new URL(url, base), options) });
let payload = await load(lat, lon);
if (!payload.relief.pointField) throw Error('Actual point field required, not an overview fallback');
if (coordinates.length === 5) {
  const primary = await load(primaryLat, primaryLon);
  if (!primary.relief.pointField) throw Error('Actual actor point field required');
  const relief = composeReliefInterests(primary.overview, primary.relief, payload.relief, { radius });
  payload = { ...payload, relief, packet: relief.gpuPacket(radius) };
}
const elevation = payload.relief.sampleHeight(lat, lon);
const query = createReliefViewRayQuery({ radius, ...payload });
const frame = world.geographicFrame({ lat, lon, height: elevation + clearance }, body);
const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, right: frame.east, up: frame.north };
const options = { fovDegrees: 60, aspect: 1.3 };
const start = performance.now();
const interest = world.surfaceViewInterest(frame.origin, basis.forward, body, query);
const footprint = world.surfaceViewFootprint(frame.origin, basis, body, { ...options, surfaceRayQuery: query });
const coldMs = performance.now() - start;
const before = query.stats().samples, warmStart = performance.now();
for (let i = 0; i < 100; i++) {
  world.surfaceViewInterest(frame.origin, basis.forward, body, query);
  world.surfaceViewFootprint(frame.origin, basis, body, { ...options, surfaceRayQuery: query });
}
const warmMs = (performance.now() - warmStart) / 100;
const metresPerPixel = interest.distance * Math.tan(options.fovDegrees * Math.PI / 360) / 638;
const provider = selectImageryProvider({ latitude: interest.lat, longitude: interest.lon, metresPerPixel });
const demand = provider && planDetailImageryDemand({ latitude: interest.lat, longitude: interest.lon,
  height: interest.distance, metresPerPixel, provider, footprintBounds: footprint, maxTiles: 4 });
if (interest.target !== 'surface' || Math.abs(interest.distance - clearance) > .051
  || !footprint || query.stats().samples !== before) throw Error(JSON.stringify({ interest, footprint, stats: query.stats() }));
console.log(JSON.stringify({ status: 'PASS', base: base.href, latitude: lat, longitude: lon,
  elevation, clearance, actor: coordinates.length === 5 ? [primaryLat, primaryLon] : null,
  version: payload.packet[0], bound: payload.packet[6], interest,
  referenceFootprint: world.surfaceViewFootprint(frame.origin, basis, body, options),
  footprint, metresPerPixel, provider: provider?.id ?? null,
  demand: demand && { zoom: demand.zoom, tiles: demand.tiles.map(item => item.tile.key) },
  coldMs, warmMs, stats: query.stats(),
  scope: 'Actual HTTPS verified field and f64 host IO hints; not GPU/ordinary frame/FPS/native acceptance.' }, null, 2));
