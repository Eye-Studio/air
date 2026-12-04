import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGlobalRelief } from '../engine/terrain/planet-relief-stream.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { createReliefViewRayQuery } from '../engine/terrain/relief-view-query.mjs';

const R = 6371000, RAD = Math.PI / 180;
const WEST_X = 2879, EAST_X = 2880, REGION_Y = 1072;
const TILE = 513, OVERLAP_COLS = 288, COL_OFFSET = 225, UNION_W = 738, UNION_H = 513;
const PAD_LAT = 22.96875, PAD_LON = 0;
const MOAT_CELLS = 16;
const HEIGHT_TOL = 1e-4, RAY_TOL = 0.05;
const worktree = fileURLToPath(new URL('..', import.meta.url));
const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;

function tilePaths(root, x, y) {
  const base = join(resolve(root), 'regions/16', String(x), String(y));
  return { base, bin: base + '.bin', json: base + '.json' };
}

function loadTile(root, x, y) {
  const { bin, json } = tilePaths(root, x, y);
  if (!existsSync(bin) || !existsSync(json)) throw Error(`missing ${x}/${y}`);
  const meta = JSON.parse(readFileSync(json, 'utf8'));
  const bytes = readFileSync(bin);
  assert.equal(bytes.length, meta.bytes, `bytes ${x}/${y}`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.sha256, `sha ${x}/${y}`);
  const blendCells = Math.min(32, (meta.width - 1) / 2);
  return { meta, bytes, field: createPointHeightField(bytes, meta, { blendCells }) };
}

function verifyOverlap(west, east) {
  const w = new DataView(west.bytes.buffer, west.bytes.byteOffset, west.bytes.byteLength);
  const e = new DataView(east.bytes.buffer, east.bytes.byteOffset, east.bytes.byteLength);
  let mismatches = 0, first = null;
  for (let row = 0; row < TILE; row++) for (let col = 0; col < OVERLAP_COLS; col++) {
    const a = w.getFloat32((row * TILE + COL_OFFSET + col) * 4, true);
    const b = e.getFloat32((row * TILE + col) * 4, true);
    if (a !== b) {
      mismatches++;
      if (!first) first = { row, westCol: COL_OFFSET + col, eastCol: col, west: a, east: b };
    }
  }
  return { equal: mismatches === 0, mismatches, first, samples: OVERLAP_COLS * TILE };
}

function buildNaiveUnion(west, east) {
  const unionBytes = new Uint8Array(UNION_W * UNION_H * 4);
  const out = new DataView(unionBytes.buffer);
  const w = new DataView(west.bytes.buffer, west.bytes.byteOffset, west.bytes.byteLength);
  const e = new DataView(east.bytes.buffer, east.bytes.byteOffset, east.bytes.byteLength);
  const copyWest = (ux, wx) => out.setFloat32(ux * 4, w.getFloat32(wx * 4, true), true);
  const copyEast = (ux, ex) => out.setFloat32(ux * 4, e.getFloat32(ex * 4, true), true);
  for (let row = 0; row < TILE; row++) {
    const baseU = row * UNION_W, baseW = row * TILE, baseE = row * TILE;
    for (let x = 0; x < 225; x++) copyWest(baseU + x, baseW + x);
    for (let x = 225; x < 513; x++) copyWest(baseU + x, baseW + x);
    for (let x = 513; x < UNION_W; x++) copyEast(baseU + x, baseE + (x - 225));
  }
  const meta = {
    ...west.meta, width: UNION_W, height: UNION_H, bytes: unionBytes.length,
    origin: [...west.meta.origin], step: [...west.meta.step],
  };
  const blendCells = Math.min(32, (UNION_W - 1) / 2);
  return { bytes: unionBytes, meta,
    field: createPointHeightField(unionBytes, meta, { blendCells }), raw: out };
}

function gridProbes(field, region, fractions = [0.05, 0.25, 0.5, 0.75, 0.95]) {
  const probes = [];
  for (const fy of fractions) for (const fx of fractions) {
    const lat = field.center[1] + (fy - 0.5) * (field.height - 1) * field.step[1];
    const lon = field.center[0] + (fx - 0.5) * (field.width - 1) * field.step[0];
    probes.push({ region, lat, lon, fx, fy });
  }
  return probes;
}

function moatProbes(actor) {
  const probes = [];
  const { center, step, width, height } = actor;
  for (const cells of [0.5, 1, 2, 4, 8, 12, 16, 20, 24]) {
    const lat = center[1];
    probes.push({ region: 'moat-west', lat, lon: center[0] - ((width - 1) / 2 + cells) * step[0] });
    probes.push({ region: 'moat-east', lat, lon: center[0] + ((width - 1) / 2 + cells) * step[0] });
    probes.push({ region: 'moat-north', lat: center[1] + ((height - 1) / 2 + cells) * step[1], lon: center[0] });
    probes.push({ region: 'moat-south', lat: center[1] - ((height - 1) / 2 + cells) * step[1], lon: center[0] });
  }
  return probes;
}

function actorInterior(actor) {
  const [lat0, lon0] = actor.center;
  const dy = actor.step[1], dx = actor.step[0];
  const y0 = (actor.height - 1) / 2 - actor.blendCells - 1;
  const x0 = (actor.width - 1) / 2 - actor.blendCells - 1;
  const probes = [];
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    probes.push({ region: 'actor-core', lat: lat0 + j * y0 * dy, lon: lon0 + i * x0 * dx });
  }
  return probes;
}

function radialRay(lat, lon, altitude) {
  const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD);
  const sl = Math.sin(lon * RAD), cl = Math.cos(lon * RAD);
  const ux = c * sl, uy = s, uz = c * cl, r = R + altitude;
  return { origin: { x: ux * r, y: uy * r, z: uz * r },
    direction: { x: -ux, y: -uy, z: -uz } };
}

test('Rocket pad adjacent tiles: overlap, naive 738x513 union CPU oracle vs point-pair', {
  skip: !assetRoot && 'Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root',
  timeout: 120000,
}, async t => {
  const west = loadTile(assetRoot, WEST_X, REGION_Y);
  const east = loadTile(assetRoot, EAST_X, REGION_Y);
  const overlap = verifyOverlap(west, east);
  assert.ok(overlap.equal, `overlap mismatch count=${overlap.mismatches} first=${JSON.stringify(overlap.first)}`);

  const union = buildNaiveUnion(west, east);
  assert.equal(union.field.width, UNION_W);
  assert.equal(union.field.height, UNION_H);
  assert.equal(west.meta.origin[0] + (COL_OFFSET) * west.meta.step[0],
    east.meta.origin[0], 'tile column alignment');

  const globalPath = join(worktree, 'assets/world/terrain/global');
  if (!existsSync(join(globalPath, 'relief-10min.airdem'))) {
    t.skip('Permanent ETOPO overview absent on this host');
    return;
  }
  const fetch = async url => new Response(readFileSync(join(worktree, url.replace(/^\//, ''))));
  const parentPayload = await loadGlobalRelief({ radius: R, detail: { lat: PAD_LAT, lon: PAD_LON }, fetch });
  const parent = parentPayload.relief;

  const actor = createPointRelief(parent, east.field, { radius: R });
  const cameraLayer = createPointRelief(parent, west.field, { radius: R });
  const pair = composePointReliefCamera(actor, cameraLayer, { radius: R, moatCells: MOAT_CELLS });
  const unionRelief = createPointRelief(parent, union.field, { radius: R });

  const probes = [
    ...actorInterior(east.field),
    ...gridProbes(east.field, 'actor-grid'),
    ...gridProbes(west.field, 'camera-grid'),
    ...gridProbes(union.field, 'union-grid'),
    ...moatProbes(east.field),
    { region: 'centre', lat: PAD_LAT, lon: PAD_LON },
    { region: 'etopo-out', lat: 21.5, lon: 2.5 },
  ];

  let actorProtected = 0;
  for (const p of probes) {
    const [x, y] = east.field.coordinate(p.lat, p.lon);
    if (x > east.field.blendCells && x < east.field.width - 1 - east.field.blendCells
      && y > east.field.blendCells && y < east.field.height - 1 - east.field.blendCells) {
      const a = actor.sampleHeight(p.lat, p.lon), d = pair.sampleHeight(p.lat, p.lon);
      assert.ok(Math.abs(a - d) < HEIGHT_TOL, `actor support ${p.lat},${p.lon}`);
      actorProtected++;
    }
  }
  assert.ok(actorProtected >= 4);

  const sampleCompare = [];
  for (const p of probes) {
    const pairH = pair.sampleHeight(p.lat, p.lon);
    const unionH = unionRelief.sampleHeight(p.lat, p.lon);
    const parentH = parent.sampleHeight(p.lat, p.lon);
    const rawUnion = union.field.sample(p.lat, p.lon);
    const err = Math.abs(pairH - unionH);
    if (err > HEIGHT_TOL) {
      sampleCompare.push({ ...p, pairH, unionH, parentH,
        rawHeight: rawUnion?.height ?? null, rawWeight: rawUnion?.weight ?? null, err });
    }
  }

  for (let row = 0; row < TILE; row += 64) for (let col = 225; col < 288; col += 21) {
    const u = union.raw.getFloat32((row * UNION_W + col) * 4, true);
    const w = new DataView(west.bytes.buffer).getFloat32((row * TILE + col) * 4, true);
    assert.equal(u, w, `raw union overlap storage row=${row} col=${col}`);
  }

  const rays = [
    radialRay(PAD_LAT, PAD_LON, 800),
    radialRay(PAD_LAT, -0.05, 1200),
    radialRay(PAD_LAT, 0.06, 600),
    radialRay(23.01, 0.02, 500),
  ];
  const qPair = createReliefViewRayQuery({ radius: R, relief: pair, packet: pair.gpuPacket(R) });
  const qUnion = createReliefViewRayQuery({ radius: R, relief: unionRelief, packet: unionRelief.gpuPacket(R) });
  const rayCompare = [];
  for (const ray of rays) {
    const tp = qPair(ray.origin, ray.direction);
    const tu = qUnion(ray.origin, ray.direction);
    if (tp === null && tu === null) continue;
    const err = tp === null || tu === null ? Infinity : Math.abs(tp - tu);
    if (err > RAY_TOL) rayCompare.push({ tp, tu, err, stats: { pair: qPair.stats(), union: qUnion.stats() } });
  }

  const report = {
    scope: 'CPU test-only oracle; no production union switch',
    assetRoot: resolve(assetRoot),
    tiles: { west: west.meta.key, east: east.meta.key, columnOffset: COL_OFFSET },
    overlap: { samples: overlap.samples, bitwiseEqual: overlap.equal },
    union: { width: UNION_W, height: UNION_H, origin: union.meta.origin },
    pair: { schema: pair.gpuPacket(R)[0], moatCells: MOAT_CELLS, actorProtectedSamples: actorProtected },
    sampleMismatches: sampleCompare.length,
    sampleFailures: sampleCompare.slice(0, 24),
    rayMismatches: rayCompare.length,
    rayFailures: rayCompare.slice(0, 8),
    tolerances: { height: HEIGHT_TOL, ray: RAY_TOL },
    unresolved: { pairTrace: qPair.stats().unresolved, unionTrace: qUnion.stats().unresolved },
    runtimeGates: 'browser GPU pair bank, Jolt contacts, native GLO-30 point parity not executed here',
  };
  t.diagnostic(JSON.stringify(report));
  console.log(JSON.stringify(report));
});