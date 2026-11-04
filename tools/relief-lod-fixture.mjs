import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ETOPO60_PACK } from '../engine/terrain/etopo-source.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { buildReliefLodPyramid } from '../engine/terrain/relief-lod-pyramid.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function encode(values) {
  const bytes = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) bytes.writeFloatLE(values[i], i * 4);
  return bytes;
}

function encodeBounds(values) {
  const bytes = Buffer.alloc(values.length * 8);
  for (let i = 0; i < values.length; i++) bytes.writeDoubleLE(values[i], i * 8);
  return bytes;
}

async function newOutput(directory) {
  if (!directory || !path.isAbsolute(directory)) throw Error('Supply --out=<new absolute directory>');
  const absolute = path.resolve(directory);
  for (let current = path.dirname(absolute); ; current = path.dirname(current)) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
    if (current === path.dirname(current)) break;
  }
  await mkdir(absolute);
  return absolute;
}

export async function loadReliefLodSource({ x = 37, y = 8 } = {}) {
  if (!Number.isInteger(x) || x < 0 || x > 71 || !Number.isInteger(y) || y < 1 || y > 33) {
    throw RangeError('Fine relief window address');
  }
  const dataRoot = path.join(root, 'assets/world/terrain/global');
  const tileRoot = path.join(dataRoot, 'tiles-60s');
  const manifestBytes = await readFile(path.join(tileRoot, 'manifest.json'));
  if (manifestBytes.length !== ETOPO60_PACK.manifestBytes || sha(manifestBytes) !== ETOPO60_PACK.manifestSha256) {
    throw Error('ETOPO manifest identity');
  }
  const manifest = JSON.parse(manifestBytes), tileBytes = [], sources = [];
  for (let i = 0; i < 4; i++) {
    const tx = (x + i % 2) % 72, ty = y + Math.floor(i / 2), file = `${tx}/${ty}.airtile`;
    const entry = manifest.tiles[`relief60/${tx}/${ty}`];
    if (entry?.file !== file || entry.bytes !== ETOPO60_PACK.tileBytes) throw Error('ETOPO tile entry');
    const bytes = await readFile(path.join(tileRoot, file));
    if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256) throw Error('ETOPO tile integrity');
    tileBytes.push(bytes); sources.push({ file, bytes: bytes.length, sha256: sha(bytes) });
  }
  const parentBytes = await readFile(path.join(dataRoot, 'relief-10min.airdem'));
  const base = decodeGlobalRelief(parentBytes), radius = 6371000;
  const field = createFineRelief(base, tileBytes, { x, y, radius });
  const packet = field.gpuPacket(radius), offset = packet[9], size = packet[10];
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || packet.length !== offset + size * size) {
    throw Error('Unexpected actual fine-field packet');
  }
  const source = { width: size, height: size, heights: packet.slice(offset) };
  return { source, base, field, tileBytes, radius, x, y, provenance: {
    sourceWidth: size, sourceHeight: size, sourceHeightSha256: sha(encode(source.heights)),
    manifestSha256: sha(manifestBytes), parentSha256: sha(parentBytes), sources,
  } };
}

export async function runReliefLodFixture({ x = 37, y = 8, out } = {}) {
  const { source, provenance } = await loadReliefLodSource({ x, y });
  const started = performance.now(), levels = buildReliefLodPyramid(source);
  const elapsedMs = performance.now() - started;
  const directory = await newOutput(out);
  const report = {
    format: 'air-relief-lod-experiment-v1', status: 'offline-model-only-not-runtime-admitted',
    units: 'metres', verticalCrs: 3855, byteOrder: 'little-endian', x, y,
    ...provenance, elapsedMs,
    limits: ['No WGSL-f32/coordinate/root/normal certificate', 'No blend or neighbor seam admission',
      'No physics, renderer, native-host, public default or FPS change'], levels: [],
  };
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i], bytes = encode(level.heights), file = `level-${i}.f32`;
    const bounds = level.cellErrorBoundsM, boundBytes = encodeBounds(bounds), boundFile = `level-${i}-cell-errors.f64`;
    const sorted = i ? bounds.slice().sort() : null;
    const quantile = q => sorted ? sorted[Math.floor(q * (sorted.length - 1))] : 0;
    if (i) {
      await writeFile(path.join(directory, file), bytes, { flag: 'wx' });
      await writeFile(path.join(directory, boundFile), boundBytes, { flag: 'wx' });
    }
    report.levels.push({ level: i, width: level.width, height: level.height, bytes: bytes.length,
      file: i ? file : null, sha256: sha(bytes), model: level.model,
      errorBoundM: level.errorBoundM, measuredResidualM: level.measuredResidualM,
      roundoffMarginM: level.roundoffMarginM, boundaryErrorBoundM: level.boundaryErrorBoundM,
      cellBoundsFile: i ? boundFile : null, cellBoundsBytes: boundBytes.length,
      cellBoundsSha256: sha(boundBytes), cellBoundsRangeM: {
        minimum: quantile(0), median: quantile(.5), p95: quantile(.95), maximum: quantile(1),
      } });
  }
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).map(arg => {
    const match = arg.match(/^--(x|y|out)=(.+)$/);
    if (!match) throw Error('Expected --x=<n> --y=<n> --out=<new absolute directory>');
    return [match[1], match[1] === 'out' ? match[2] : Number(match[2])];
  }));
  const report = await runReliefLodFixture(args);
  console.log(JSON.stringify({ status: report.status, source: [report.sourceWidth, report.sourceHeight],
    elapsedMs: report.elapsedMs, levels: report.levels.map(({ level, width, height, errorBoundM, cellBoundsRangeM }) =>
      ({ level, width, height, errorBoundM, cellBoundsRangeM })) }, null, 2));
}
