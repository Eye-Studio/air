import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPlanetMeshFixtureField, hash } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createOwnedPrimaryPlanetCover } from '../engine/terrain/planet-screen-error-cover.mjs';
import { createPlanetMeshSeedWGSL } from '../shaders/webgpu/planet-mesh-seed.mjs';
import { meshTriangleReference } from './planet-mesh-ray-fixture.mjs';

const ROOT = resolve(import.meta.dirname, '..');
export function primaryCoverCamera(view) {
  if (!Number.isFinite(view.verticalFovDegrees) || view.verticalFovDegrees <= 0 || view.verticalFovDegrees >= 170)
    throw RangeError('Primary physical FOV');
  return { position: view.position, forward: view.forward, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 },
    fov: Math.atan(2 * Math.tan(view.verticalFovDegrees * Math.PI / 360)) * 360 / Math.PI };
}
export async function buildPrimaryViewCoverFixture(assetRoot) {
  const input = await loadPlanetMeshFixtureField({ assetRoot });
  if (input.source.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Primary cover source identity');
  const source = prepareGeographicSectorHeightBounds({ snapshot: snapshotMeshReliefSource(input.relief, { radius: input.source.radius }), generation: input.source.packetSha256 });
  const view = { position: { x: 0, y: 0, z: source.radius + 200000 }, forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 };
  const started = performance.now(), cover = createOwnedPrimaryPlanetCover({ source, views: [view] });
  const preparationMs = performance.now() - started;
  // Air rays use height-normalized UV +/-0.5. Match the planner's PHYSICAL
  // vertical FOV, rather than silently validating a narrower raster view.
  const camera = primaryCoverCamera(view);
  const streams = new Map(), offsets = new Map(), descriptors = cover.meshes.map(m => ({ anchor: m.anchor, generation: m.generation }));
  for (const field of ['positions', 'indices', 'bodyHigh', 'bodyLow']) {
    const size = cover.meshes.reduce((n, m) => n + m[field].byteLength, 0), data = new Uint8Array(size); let at = 0;
    for (let i = 0; i < cover.meshes.length; i++) {
      const a = cover.meshes[i][field], b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); data.set(b, at);
      descriptors[i][field] = { offset: at, bytes: b.length }; at += b.length;
    }
    const file = field + '.bin'; streams.set(file, data); offsets.set(field, { file, bytes: size, sha256: hash(data) });
  }
  const fixture = { schema: 1, source: input.source, generation: cover.generation, width: view.width, height: view.height, view, camera,
    shaderSha256: hash(createPlanetMeshSeedWGSL({ bodySplit: true })), streams: Object.fromEntries(offsets), meshes: descriptors,
    plan: cover.plan, maximumPixelError: cover.screenError.maximumPixelError, pixelError: .75, sampleStep: 40,
    triangles: cover.meshes.reduce((n, m) => n + m.indices.length / 3, 0), payloadBytes: cover.payloadBytes,
    scope: 'Selected complete primary view at physical60deg, not universal ray/normal or game FPS admission' };
  return { fixture, cover, streams, source, preparationMs };
}

function nearest(parts, direction) {
  let best = null;
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k]; let lo = 0, hi = best?.distance ?? 1e8;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(direction[axis]) < 1e-15) { if (p.low[axis] > 0 || p.high[axis] < 0) hi = -1; }
      else { const a = p.low[axis] / direction[axis], b = p.high[axis] / direction[axis]; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); }
    }
    if (lo > hi) continue;
    const hit = meshTriangleReference(p.positions, p.indices, [0, 0, 0, best?.distance ?? 1e8, ...direction, 0]);
    if (hit[0] > 0) best = { distance: hit[0], mesh: k, triangle: hit[3] };
  }
  return best;
}

export function analyzePrimaryViewCover(report, expected) {
  const { fixture: f, cover, source } = expected;
  if (report?.status !== 'GPU_COMPLETE' || report.phase !== 'disposed' || !Array.isArray(report.errors) || report.errors.length
    || report.fixtureSha256 !== hash(JSON.stringify(f, null, 2)) || report.shaderSha256 !== f.shaderSha256
    || report.uploadedMeshes !== f.meshes.length || report.nonfinite !== 0 || report.totalHits !== f.width * f.height
    || report.omittedDrawHits !== 0 || report.omittedEncoderNonfinite !== f.width * f.height
    || !Array.isArray(report.samples) || report.samples.length !== f.width / 40 * (f.height / 40)) throw Error('Primary cover GPU identity/completion/coverage');
  const parts = cover.meshes.map(m => {
    const positions = Float64Array.from(m.bodyHigh, (v, i) => v + m.bodyLow[i] - Object.values(f.camera.position)[i % 3]);
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) { low[i % 3] = Math.min(low[i % 3], positions[i]); high[i % 3] = Math.max(high[i % 3], positions[i]); }
    return { positions, indices: m.indices, low, high };
  });
  const errors = [], seen = new Set(); let maximumDepthErrorMeters = 0, maximumRadialResidualMeters = 0;
  for (const sample of report.samples) {
    if (!Array.isArray(sample) || sample.length !== 6 || Array.from({ length: 6 }, (_, i) => sample[i]).some(n => !Number.isFinite(n))) throw Error('Primary sample shape');
    const [x, y, nx, ny, nz, distance] = sample, key = y * f.width + x;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 20 || x >= f.width || y < 20 || y >= f.height || (x - 20) % 40 || (y - 20) % 40 || seen.has(key)) throw Error('Primary sample grid');
    seen.add(key);
    const tangent = Math.tan(f.view.verticalFovDegrees * Math.PI / 360);
    const raw = [2 * (x + .5 - f.width / 2) / f.height * tangent, -2 * (y + .5 - f.height / 2) / f.height * tangent, -1];
    const length = Math.hypot(...raw), direction = raw.map(n => n / length), hit = nearest(parts, direction);
    if (!hit || !(distance > 0)) { errors.push('coverage ' + key); continue; }
    const delta = Math.abs(distance - hit.distance), tolerance = .02 + hit.distance * 3e-6;
    maximumDepthErrorMeters = Math.max(maximumDepthErrorMeters, delta);
    if (delta > tolerance) errors.push('depth ' + key);
    const p = Object.values(f.camera.position).map((v, i) => v + direction[i] * distance), r = Math.hypot(...p);
    const lat = Math.asin(p[1] / r) * 180 / Math.PI, lon = Math.atan2(p[0], p[2]) * 180 / Math.PI;
    const height = source.sampleHeight(lat, lon), bound = cover.screenError.assessments[hit.mesh].positionErrorMeters;
    if (!Number.isFinite(height) || !Number.isFinite(bound) || bound < 0) throw Error('Primary canonical reference finite bound');
    const residual = Math.abs(r - source.radius - height);
    maximumRadialResidualMeters = Math.max(maximumRadialResidualMeters, residual);
    if (residual > bound + tolerance) errors.push('source residual ' + key);
    if (Math.abs(Math.hypot(nx, ny, nz) - 1) > .002 || nx * p[0] + ny * p[1] + nz * p[2] <= 0) errors.push('normal ' + key);
  }
  return { status: errors.length ? 'REJECT' : 'PASS', errors, samples: seen.size, meshes: f.meshes.length, triangles: f.triangles,
    maximumPixelError: f.maximumPixelError, maximumDepthErrorMeters, maximumRadialResidualMeters,
    preparationMs: expected.preparationMs, scope: f.scope };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, assetRoot, path] = process.argv.slice(2), expected = await buildPrimaryViewCoverFixture(assetRoot);
  if (command === 'stage') {
    const destination = resolve(path); if (!destination.replaceAll('\\', '/').includes('/dist/tests/')) throw Error('Private QA destination required');
    await mkdir(destination, { recursive: true });
    for (const [file, bytes] of expected.streams) await writeFile(join(destination, file), bytes);
    await writeFile(join(destination, 'fixture.json'), JSON.stringify(expected.fixture, null, 2));
    for (const [from, to] of [['rhi/planet-mesh-seed-pass.mjs', 'planet-mesh-seed-pass.mjs'], ['shaders/webgpu/planet-mesh-seed.mjs', 'planet-mesh-seed.mjs'], ['tests/primary-view-cover-gpu.html', 'index.html']]) {
      let text = await readFile(join(ROOT, from), 'utf8');
      if (to === 'planet-mesh-seed-pass.mjs') text = text.replace('../shaders/webgpu/planet-mesh-seed.mjs', './planet-mesh-seed.mjs');
      await writeFile(join(destination, to), text);
    }
    console.log(JSON.stringify({ meshes: expected.fixture.meshes.length, triangles: expected.fixture.triangles, preparationMs: expected.preparationMs }));
  } else if (command === 'analyze') {
    const result = analyzePrimaryViewCover(JSON.parse(await readFile(path, 'utf8')), expected); console.log(JSON.stringify(result, null, 2)); if (result.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Expected stage|analyze assetRoot path');
}
