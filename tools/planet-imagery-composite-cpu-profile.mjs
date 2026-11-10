import { createHash } from 'node:crypto';
import { readFile, open } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const yieldTask = () => new Promise(done => setTimeout(done, 0));
export const CASES = Object.freeze([
  Object.freeze({ name: 'parent-only', detailCount: 0 }),
  Object.freeze({ name: '4details', detailCount: 4 }),
  Object.freeze({ name: '8details', detailCount: 8 }),
]);

function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) throw RangeError(label);
}

/** Synthetic pixels only: no source assets, network, bitmap API, or GPU. */
export function createCompositeFixture({ tileEdge = 512, atlasEdge = 1024,
  seed = 0x414952 } = {}) {
  integer(tileEdge, 1, 512, 'tileEdge must be 1..512');
  integer(atlasEdge, 1, 1024, 'atlasEdge must be 1..1024');
  integer(seed, 0, 0xffffffff, 'seed must be uint32');
  const bounds = { latMin: 40, latMax: 42, lonMin: 70, lonMax: 72 };
  function group(level, minLat, minLon, span) {
    return Array.from({ length: 4 }, (_, index) => {
      const xTile = index % 2, yTile = Math.floor(index / 2);
      const data = new Uint8ClampedArray(tileEdge * tileEdge * 4);
      for (let y = 0; y < tileEdge; y++) for (let x = 0; x < tileEdge; x++) {
        const offset = (y * tileEdge + x) * 4;
        const v = (seed + Math.imul(x + 1, 17) + Math.imul(y + 1, 31)
          + Math.imul(level * 4 + index + 1, 53)) >>> 0;
        data[offset] = v & 255;
        data[offset + 1] = (v + x * 7 + level * 29) & 255;
        data[offset + 2] = (v + y * 11 + index * 41) & 255;
        data[offset + 3] = level === 0 ? 255
          : (Math.floor(x / 8) + Math.floor(y / 8) + index) % 7 === 0 ? 0
            : (x + y + index) % 5 === 0 ? 128 : 255;
      }
      return { width: tileEdge, height: tileEdge,
        bounds: { latMin: minLat + yTile * span, latMax: minLat + (yTile + 1) * span,
          lonMin: minLon + xTile * span, lonMax: minLon + (xTile + 1) * span }, data };
    });
  }
  const parents = group(0, 40, 70, 1);
  // Coarse-to-fine overlapping levels exercise nodata, seams and edge feathering.
  const details = [...group(1, 40.5, 70.5, 0.5), ...group(2, 40.75, 70.75, 0.25)];
  return { width: atlasEdge, height: atlasEdge, bounds, parents, details,
    settings: { synthetic: true, generator: 'geographic-rgba-pattern-v1', seed,
      tileEdge, atlasEdge, batchRows: 16, edgeFeatherTexels: 16,
      parentLayout: '2x2 opaque, 1 degree per tile',
      childLayout: '4 central 0.5-degree tiles then 4 central 0.25-degree tiles',
      childAlpha: 'deterministic 0/128/255; straight-alpha sRGB RGBA8' } };
}

export function fixtureManifest(fixture) {
  const describe = layer => ({ width: layer.width, height: layer.height,
    bounds: layer.bounds, rgbaSha256: sha(layer.data) });
  return { ...fixture.settings, bounds: fixture.bounds,
    parents: fixture.parents.map(describe), details: fixture.details.map(describe) };
}

/** Same geographic row slicing and copy-back as composePlanetDetail's host loop. */
export async function composePublication(fixture, detailCount, {
  now = () => performance.now(), schedule = yieldTask,
} = {}) {
  if (![0, 4, 8].includes(detailCount)) throw RangeError('detailCount must be 0, 4 or 8');
  const start = now();
  const data = new Uint8ClampedArray(fixture.width * fixture.height * 4);
  const latStep = (fixture.bounds.latMax - fixture.bounds.latMin) / fixture.height;
  const details = fixture.details.slice(0, detailCount), batches = [];
  for (let row = 0; row < fixture.height; row += 16) {
    const height = Math.min(16, fixture.height - row);
    const batchStart = now();
    const rows = composeGeographicImagery({ width: fixture.width, height,
      bounds: { ...fixture.bounds, latMax: fixture.bounds.latMax - row * latStep,
        latMin: fixture.bounds.latMax - (row + height) * latStep },
      parents: fixture.parents, details, edgeFeatherTexels: fixture.settings.edgeFeatherTexels });
    const composeEnd = now();
    data.set(rows, row * fixture.width * 4);
    const copyEnd = now();
    await schedule();
    const yieldEnd = now();
    batches.push({ row, height, composeMs: composeEnd - batchStart,
      copyMs: copyEnd - composeEnd, activeMs: copyEnd - batchStart,
      yieldMs: yieldEnd - copyEnd, wholeMs: yieldEnd - batchStart });
  }
  const end = now();
  // Hashing is deliberately outside the publication timing window.
  return { data, timing: { wholePublicationMs: end - start,
    activeBatchMs: batches.reduce((sum, batch) => sum + batch.activeMs, 0),
    schedulerWaitMs: batches.reduce((sum, batch) => sum + batch.yieldMs, 0),
    batches, outputSha256: sha(data) } };
}

export async function profileComposite({ warmups = 1, measurements = 3,
  fixtureOptions = {}, schedule = yieldTask, now = () => performance.now() } = {}) {
  integer(warmups, 0, 2, 'warmups must be 0..2');
  integer(measurements, 1, 3, 'measurements must be 1..3');
  const fixture = createCompositeFixture(fixtureOptions);
  const sources = [];
  for (const relative of ['../engine/world/imagery-composite.mjs',
    '../env/browser/planet-detail-imagery.mjs', './planet-imagery-composite-cpu-profile.mjs']) {
    const url = new URL(relative, import.meta.url);
    sources.push({ url: url.href, sha256: sha(await readFile(url)), hashEncoding: 'exact file bytes' });
  }
  const cases = [];
  for (const entry of CASES) {
    const raw = [];
    for (let i = 0; i < warmups + measurements; i++) {
      const { timing } = await composePublication(fixture, entry.detailCount, { now, schedule });
      raw.push({ phase: i < warmups ? 'warmup' : 'measurement',
        index: i < warmups ? i : i - warmups, ...timing });
    }
    if (new Set(raw.map(run => run.outputSha256)).size !== 1) throw Error('Nondeterministic publication');
    cases.push({ ...entry, raw });
  }
  return { schema: 1, scope: 'SYNTHETIC pure CPU composeGeographicImagery; not browser FPS',
    exclusions: ['bitmap decode/readback', 'GPU upload/mip generation', 'browser rendering/FPS',
      'network/streaming', 'fixture generation and hashing'],
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    protocol: { warmups, measurements, casesInOrder: CASES.map(entry => entry.name),
      batchRows: 16, scheduler: schedule === yieldTask ? 'setTimeout(0), including final batch' : 'injected',
      wholePublication: 'output allocation, all batches/copies and scheduler waits; excludes output hash',
      activeBatch: 'compositor and copy-back only, excludes scheduler wait' },
    sources, fixture: fixtureManifest(fixture), cases };
}

export async function main(args = process.argv.slice(2)) {
  if (args.length !== 1) throw Error('Usage: node tools/planet-imagery-composite-cpu-profile.mjs OUTPUT.json');
  // Claim the receipt before expensive work; never overwrite another run's evidence.
  const file = await open(resolve(args[0]), 'wx');
  try {
    await file.writeFile(`${JSON.stringify(await profileComposite(), null, 2)}\n`);
  } finally { await file.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
