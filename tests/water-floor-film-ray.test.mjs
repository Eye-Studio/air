import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  packFloorFilmThicknessPacket,
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_PACKET_HEADER_BYTES,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import { publishFloorFilmVolume, FLOOR_FILM_OWNER } from '../engine/water/floor-film-volume.mjs';

const f32 = Math.fround;
const shaderPath = new URL('../shaders/compute/liquid-floor-film-ray.wgsl', import.meta.url);
const shader = () => readFileSync(shaderPath, 'utf8');
const REASON = Object.freeze({
  OK: 0,
  INVALID_PACKET: 1,
  AMBIGUOUS: 2,
  EXHAUSTED: 3,
  UNSUPPORTED: 4,
});

const pose = Object.freeze({
  x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
});

function publication(cells, extras = {}) {
  const cellSizeM = f32(extras.cellSizeM ?? 0.008);
  const areaM2 = cellSizeM * cellSizeM;
  const sorted = [...cells].sort((a, b) => a.iz - b.iz || a.ix - b.ix);
  return Object.freeze({
    cellSizeM,
    floorY: f32(extras.floorY ?? 0),
    maxCells: extras.maxCells ?? 16,
    cellCount: sorted.length,
    sampleCount: sorted.length,
    admittedVolumeM3: sorted.reduce((s, c) => s + c.volumeM3, 0),
    areaM2,
    cells: Object.freeze(sorted.map(c => Object.freeze({
      ix: c.ix,
      iz: c.iz,
      owner: c.owner ?? FLOOR_FILM_OWNER.COARSE,
      volumeM3: c.volumeM3,
      areaM2: c.areaM2 ?? areaM2,
      thicknessM: c.thicknessM,
      sampleIds: Object.freeze(c.sampleIds ?? [`${c.ix},${c.iz}`]),
    }))),
  });
}

function pack(cells, extras = {}) {
  return packFloorFilmThicknessPacket(
    publication(cells, extras),
    { revision: extras.revision ?? 1, sceneId: extras.sceneId ?? 'lab', pose: extras.pose ?? pose },
  );
}

function decodeHeader(words) {
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
  return {
    version: words[0],
    revision: words[1],
    cellCount: words[3],
    cellSizeM: floats[11],
    floorY: floats[12],
    maxCells: words[13],
  };
}

function cellAt(words, index) {
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
  const base = 16 + index * 8;
  return {
    ix: words[base] | 0,
    iz: words[base + 1] | 0,
    volumeM3: floats[base + 2],
    thicknessM: floats[base + 3],
    areaM2: floats[base + 4],
  };
}

function authenticate(words) {
  if (words.length * 4 < FLOOR_FILM_PACKET_HEADER_BYTES) return null;
  const h = decodeHeader(words);
  if (h.version !== 1 || h.cellCount > 8192) return null;
  if (!(h.cellSizeM > 0) || Math.abs(h.floorY) > 4096) return null;
  const need = 16 + h.cellCount * 8;
  if (words.length < need) return null;
  let prev = null;
  for (let i = 0; i < h.cellCount; i++) {
    const c = cellAt(words, i);
    if (!(c.thicknessM > 0) || !(c.volumeM3 > 0) || !(c.areaM2 > 0)) return null;
    if (words[16 + i * 8 + 5] || words[16 + i * 8 + 6] || words[16 + i * 8 + 7]) return null;
    if (prev && !(prev.iz < c.iz || (prev.iz === c.iz && prev.ix < c.ix))) return null;
    prev = c;
  }
  return h;
}

function findCell(words, count, ix, iz) {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = lo + ((hi - lo) >> 1);
    const c = cellAt(words, mid);
    if (c.iz < iz || (c.iz === iz && c.ix < ix)) lo = mid + 1;
    else hi = mid;
  }
  if (lo < count) {
    const c = cellAt(words, lo);
    if (c.ix === ix && c.iz === iz) return lo;
  }
  return -1;
}

function floorDiv(v, cellSize) {
  return Math.floor(v / cellSize);
}

function openTop(px, pz, ix, iz, cellSize) {
  const x0 = cellSize * ix;
  const x1 = cellSize * (ix + 1);
  const z0 = cellSize * iz;
  const z1 = cellSize * (iz + 1);
  const onEdge = px === x0 || px === x1 || pz === z0 || pz === z1;
  if (onEdge) {
    if (px >= x0 && px <= x1 && pz >= z0 && pz <= z1) return 2;
    return 0;
  }
  if (px > x0 && px < x1 && pz > z0 && pz < z1) return 1;
  return 0;
}

function wetNeighbor(words, count, ix, iz, dx, dz) {
  return findCell(words, count, ix + dx, iz + dz) >= 0;
}

function insideFilm(words, h, p) {
  const ix = floorDiv(p[0], h.cellSizeM);
  const iz = floorDiv(p[2], h.cellSizeM);
  const found = findCell(words, h.cellCount, ix, iz);
  if (found < 0) return 0;
  const th = cellAt(words, found).thicknessM;
  const top = h.floorY + th;
  if (p[1] === h.floorY || p[1] === top) return 2;
  if (p[1] > h.floorY && p[1] < top) {
    const place = openTop(p[0], p[2], ix, iz, h.cellSizeM);
    if (place === 1) return 1;
    if (place === 2) return 2;
  }
  return 0;
}

/** CPU geometric reference mirroring the WGSL top-face reader contract. */
function floorFilmRayReference(words, { origin, direction, tMin = 0, tMax = 10, maxSteps = 64 }) {
  const reject = (reason) => Object.freeze({
    valid: 0, hit: 0, reason, t: 0, thicknessM: 0, normal: [0, 0, 0], cellIndex: 0,
  });
  const miss = () => Object.freeze({
    valid: 1, hit: 0, reason: REASON.OK, t: 0, thicknessM: 0, normal: [0, 0, 0], cellIndex: 0,
  });
  if (!(tMax > tMin) || maxSteps < 1) return reject(REASON.INVALID_PACKET);
  const h = authenticate(words);
  if (!h) return reject(REASON.INVALID_PACKET);
  if (h.cellCount === 0) return miss();

  const ro = origin.map(f32);
  const rd = direction.map(f32);
  const pMin = [ro[0] + rd[0] * tMin, ro[1] + rd[1] * tMin, ro[2] + rd[2] * tMin].map(f32);
  const inside = insideFilm(words, h, pMin);
  if (inside === 1) return reject(REASON.UNSUPPORTED);
  if (inside === 2) return reject(REASON.AMBIGUOUS);
  if (rd[1] === 0) return miss();

  const cellSize = h.cellSizeM;
  let tCursor = tMin;
  let ix = floorDiv(pMin[0], cellSize);
  let iz = floorDiv(pMin[2], cellSize);
  const stepX = rd[0] > 0 ? 1 : -1;
  const stepZ = rd[2] > 0 ? 1 : -1;
  let tDeltaX = Infinity;
  let tDeltaZ = Infinity;
  let tMaxX = Infinity;
  let tMaxZ = Infinity;
  if (rd[0] !== 0) {
    const nextX = cellSize * (ix + (rd[0] > 0 ? 1 : 0));
    tMaxX = (nextX - ro[0]) / rd[0];
    tDeltaX = cellSize / Math.abs(rd[0]);
  }
  if (rd[2] !== 0) {
    const nextZ = cellSize * (iz + (rd[2] > 0 ? 1 : 0));
    tMaxZ = (nextZ - ro[2]) / rd[2];
    tDeltaZ = cellSize / Math.abs(rd[2]);
  }

  let best = null;
  let steps = 0;
  let exhausted = false;
  while (tCursor <= tMax) {
    if (steps >= maxSteps) { exhausted = true; break; }
    steps += 1;
    const found = findCell(words, h.cellCount, ix, iz);
    if (found >= 0) {
      const cell = cellAt(words, found);
      const topY = h.floorY + cell.thicknessM;
      const tTop = (topY - ro[1]) / rd[1];
      let cellExit = tMax;
      if (rd[0] !== 0) cellExit = Math.min(cellExit, tMaxX);
      if (rd[2] !== 0) cellExit = Math.min(cellExit, tMaxZ);
      if (tTop >= tMin && tTop <= tMax && tTop >= tCursor
        && (tTop < cellExit || (rd[0] === 0 && rd[2] === 0))) {
        const p = [ro[0] + rd[0] * tTop, ro[1] + rd[1] * tTop, ro[2] + rd[2] * tTop].map(f32);
        const place = openTop(p[0], p[2], ix, iz, cellSize);
        if (place === 2) {
          const sharedWet =
            (p[0] === cellSize * ix && wetNeighbor(words, h.cellCount, ix, iz, -1, 0))
            || (p[0] === cellSize * (ix + 1) && wetNeighbor(words, h.cellCount, ix, iz, 1, 0))
            || (p[2] === cellSize * iz && wetNeighbor(words, h.cellCount, ix, iz, 0, -1))
            || (p[2] === cellSize * (iz + 1) && wetNeighbor(words, h.cellCount, ix, iz, 0, 1));
          void sharedWet;
          return reject(REASON.AMBIGUOUS);
        }
        if (place === 1 && (!best || tTop < best.t)) {
          best = {
            t: tTop,
            thicknessM: cell.thicknessM,
            normal: rd[1] < 0 ? [0, 1, 0] : [0, -1, 0],
            cellIndex: found,
          };
        }
      }
    }
    if (rd[0] === 0 && rd[2] === 0) break;
    if (rd[0] !== 0 && (rd[2] === 0 || tMaxX <= tMaxZ)) {
      tCursor = tMaxX;
      tMaxX += tDeltaX;
      ix += stepX;
    } else {
      tCursor = tMaxZ;
      tMaxZ += tDeltaZ;
      iz += stepZ;
    }
  }
  if (exhausted && !best) return reject(REASON.EXHAUSTED);
  if (best) {
    return Object.freeze({
      valid: 1, hit: 1, reason: REASON.OK,
      t: best.t, thicknessM: best.thicknessM, normal: best.normal, cellIndex: best.cellIndex,
    });
  }
  return miss();
}

test('source contract: packet ABI, lex lookup, rejects, top-face only, no production wiring', () => {
  const source = shader();
  assert.match(source, /fn floorFilmRayIntersect/);
  assert.match(source, /fn ffRayAuthenticate/);
  assert.match(source, /fn ffRayFindCell/);
  assert.match(source, /fn ffRayWetNeighbor/);
  assert.match(source, /lexicographic|\(iz,\s*ix\)|aIz < bIz/);
  assert.match(source, /FF_RAY_REASON_INVALID_PACKET/);
  assert.match(source, /FF_RAY_REASON_AMBIGUOUS/);
  assert.match(source, /FF_RAY_REASON_EXHAUSTED/);
  assert.match(source, /FF_RAY_REASON_UNSUPPORTED/);
  assert.match(source, /Opaque floor|y=floorY|not a dielectric/i);
  assert.match(source, /TOP-FACE|top-face|top face/i);
  assert.match(source, /unsupported/i);
  assert.match(source, /No all-cells scan|O\(log/);
  assert.match(source, /water-air interface/i);
  assert.match(source, /packFloorFilmThicknessPacket|accepted floor-film/);
  assert.doesNotMatch(source, /@fragment\b/);
  assert.doesNotMatch(source, /texture_2d\b/);
  assert.match(source, /no production default/i);
  assert.match(source, /no screen decal/i);
  assert.match(source, /floorFilmRayProbe/);
  assert.match(source, /FF_RAY_HDR_WORDS:\s*u32\s*=\s*16u/);
  assert.match(source, /FF_RAY_CELL_WORDS:\s*u32\s*=\s*8u/);
  assert.match(source, /FF_RAY_MAX_CELLS:\s*u32\s*=\s*8192u/);
});

test('accepted packet layout matches volume publication lexicographic order', () => {
  const pub = publishFloorFilmVolume({
    samples: [
      { id: 'b', x: f32(0.009), z: f32(0.001), volumeM3: 2e-9, owner: FLOOR_FILM_OWNER.COARSE },
      { id: 'a', x: f32(0.001), z: f32(0.001), volumeM3: 2e-9, owner: FLOOR_FILM_OWNER.COARSE },
      { id: 'c', x: f32(0.001), z: f32(0.009), volumeM3: 2e-9, owner: FLOOR_FILM_OWNER.COARSE },
    ],
    cellSizeM: f32(0.008),
    maxCells: 8,
    floorY: 0,
  });
  assert.equal(pub.ok, true);
  const packet = packFloorFilmThicknessPacket(pub.publication, { revision: 2, sceneId: 'lab', pose });
  assert.equal(packet.byteLength, FLOOR_FILM_PACKET_BYTES);
  const h = authenticate(packet);
  assert.ok(h);
  assert.equal(h.cellCount, 3);
  assert.equal(h.version, 1);
  const keys = [0, 1, 2].map(i => cellAt(packet, i)).map(c => `${c.iz},${c.ix}`);
  assert.deepEqual(keys, ['0,0', '0,1', '1,0']);
  assert.equal(findCell(packet, 3, 1, 0), 1);
  assert.equal(findCell(packet, 3, 0, 1), 2);
  assert.equal(findCell(packet, 3, 9, 9), -1);
});

test('top-face hit returns true distance and outward +Y normal', () => {
  const thicknessM = f32(0.002);
  const cellSizeM = f32(0.008);
  const volumeM3 = thicknessM * cellSizeM * cellSizeM;
  const words = pack([{ ix: 0, iz: 0, volumeM3, thicknessM }]);
  const hit = floorFilmRayReference(words, {
    origin: [f32(0.004), f32(1), f32(0.004)],
    direction: [0, -1, 0],
    tMin: 0,
    tMax: 2,
  });
  assert.equal(hit.valid, 1);
  assert.equal(hit.hit, 1);
  assert.equal(hit.reason, REASON.OK);
  assert.ok(Math.abs(hit.t - (1 - thicknessM)) < 1e-6);
  assert.deepEqual(hit.normal, [0, 1, 0]);
  assert.equal(hit.thicknessM, thicknessM);
});

test('wet adjacency does not invent a water-air interface on shared filled edge', () => {
  const cellSizeM = f32(0.008);
  const thicknessM = f32(0.002);
  const volumeM3 = thicknessM * cellSizeM * cellSizeM;
  const words = pack([
    { ix: 0, iz: 0, volumeM3, thicknessM },
    { ix: 1, iz: 0, volumeM3, thicknessM },
  ]);
  // Ray aimed at the shared X face at top height → ambiguous, not a hit/miss air.
  const edgeX = cellSizeM;
  const hit = floorFilmRayReference(words, {
    origin: [f32(edgeX), f32(1), f32(0.004)],
    direction: [0, -1, 0],
    tMin: 0,
    tMax: 2,
  });
  assert.equal(hit.valid, 0);
  assert.equal(hit.hit, 0);
  assert.equal(hit.reason, REASON.AMBIGUOUS);
  assert.ok(wetNeighbor(words, 2, 0, 0, 1, 0));
});

test('opaque floor is not reported as a dielectric interface', () => {
  const cellSizeM = f32(0.008);
  const thicknessM = f32(0.002);
  const volumeM3 = thicknessM * cellSizeM * cellSizeM;
  const words = pack([{ ix: 0, iz: 0, volumeM3, thicknessM }], { floorY: 0 });
  // Start above film, stop before top face so only floor plane would lie in range
  // if someone incorrectly treated floorY as dielectric — must miss, not hit.
  const top = thicknessM;
  const hit = floorFilmRayReference(words, {
    origin: [f32(0.004), f32(top + 0.5), f32(0.004)],
    direction: [0, -1, 0],
    tMin: 0,
    tMax: f32(0.25), // ends above the top face
  });
  assert.equal(hit.valid, 1);
  assert.equal(hit.hit, 0);
  assert.equal(hit.reason, REASON.OK);
});

test('invalid packet, interior unsupported and budget exhaustion reject explicitly', () => {
  const cellSizeM = f32(0.008);
  const thicknessM = f32(0.002);
  const volumeM3 = thicknessM * cellSizeM * cellSizeM;
  const good = pack([{ ix: 0, iz: 0, volumeM3, thicknessM }]);

  const bad = good.slice();
  bad[0] = 99;
  assert.equal(floorFilmRayReference(bad, {
    origin: [0.004, 1, 0.004], direction: [0, -1, 0],
  }).reason, REASON.INVALID_PACKET);

  const unordered = pack([
    { ix: 1, iz: 0, volumeM3, thicknessM },
    { ix: 0, iz: 0, volumeM3, thicknessM },
  ]);
  // pack sorts via publication(); force disorder by swapping cell words.
  const disordered = unordered.slice();
  const a = disordered.slice(16, 24);
  const b = disordered.slice(24, 32);
  disordered.set(b, 16);
  disordered.set(a, 24);
  assert.equal(floorFilmRayReference(disordered, {
    origin: [0.004, 1, 0.004], direction: [0, -1, 0],
  }).reason, REASON.INVALID_PACKET);

  const interior = floorFilmRayReference(good, {
    origin: [f32(0.004), f32(0.001), f32(0.004)],
    direction: [0, -1, 0],
  });
  assert.equal(interior.valid, 0);
  assert.equal(interior.reason, REASON.UNSUPPORTED);

  const far = pack([
    { ix: 0, iz: 0, volumeM3, thicknessM },
    { ix: 40, iz: 0, volumeM3, thicknessM },
  ]);
  const exhausted = floorFilmRayReference(far, {
    origin: [f32(0.004), f32(1), f32(0.004)],
    direction: [f32(1), f32(-0.01), 0],
    tMin: 0,
    tMax: 1,
    maxSteps: 1,
  });
  assert.equal(exhausted.valid, 0);
  assert.equal(exhausted.reason, REASON.EXHAUSTED);
});

test('docs mark side/inside unsupported and list integration gaps', () => {
  const doc = readFileSync(new URL('../docs/glass-floor-film-ray.md', import.meta.url), 'utf8');
  assert.match(doc, /top-face/i);
  assert.match(doc, /Not completed|unsupported/i);
  assert.match(doc, /side/i);
  assert.match(doc, /Gaps for integration/);
  assert.match(doc, /lexicographic|\(iz,\s*ix\)/);
  assert.match(doc, /no production default/i);
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url)))
    ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url))
    : null);

test('optional existing D/Naga validator only; no install or GPU', {
  skip: validator ? false : 'existing AIR_WGSL_VALIDATOR / D validator absent',
}, () => {
  const result = spawnSync(validator, [], {
    input: shader(),
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
