import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { preparePlanetSectorHeightBounds } from '../engine/terrain/planet-sector-height-bounds.mjs';
import { createPlanetSectorCover, queryPlanetSectorCover } from '../engine/terrain/planet-sector-cover.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function boundedRead(path, maximum) {
  if ((await stat(path)).size > maximum) throw RangeError('Probe input byte budget');
  const bytes = await readFile(path);
  if (bytes.length > maximum) throw RangeError('Probe input byte budget');
  return bytes;
}
function cellAt(lat, lon, level) {
  const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
  const x = Math.cos(a) * Math.sin(b), y = Math.sin(a), z = Math.cos(a) * Math.cos(b);
  const dominant = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  let face, u, v;
  if (Math.abs(x) === dominant) { face = x >= 0 ? 'px' : 'nx'; u = (x >= 0 ? -z : z) / dominant; v = y / dominant; }
  else if (Math.abs(y) === dominant) { face = y >= 0 ? 'py' : 'ny'; u = x / dominant; v = (y >= 0 ? -z : z) / dominant; }
  else { face = z >= 0 ? 'pz' : 'nz'; u = (z >= 0 ? x : -x) / dominant; v = y / dominant; }
  const n = 2 ** level, coordinate = value => Math.max(0, Math.min(n - 1, Math.floor((value + 1) * .5 * n)));
  return { face, level, x: coordinate(u), y: coordinate(v) };
}

// This consumes HISTORICAL GPU heights. It neither dispatches a new shader nor
// proves that a caller-supplied report belongs to a caller-supplied packet.
export async function probePlanetSectorSource(directory) {
  const names = ['receipt.json', 'original.json', 'original-report.json', 'relief.bin'];
  const bytes = await Promise.all(names.map(name => boundedRead(join(directory, name), name === 'relief.bin' ? 64 * 1024 * 1024 : 4 * 1024 * 1024)));
  const [receipt, fixture, report] = bytes.slice(0, 3).map(value => JSON.parse(value));
  const input = bytes[3], count = receipt.count, logical = receipt.capability?.floatCount;
  if (!Number.isSafeInteger(count) || count < 1 || count > 65536 || !Number.isSafeInteger(logical) || logical < 16
    || receipt.bindingPaddingBytes !== 64 || input.length !== logical * 4 + 64
    || input.subarray(logical * 4).some(value => value !== 0)) throw Error('Logical source length/padding');
  if (fixture.entryPoint !== 'singlePointNumericMain' || sha(fixture.code) !== receipt.codeSHA256?.original
    || fixture.outputBytes !== count * 64 || fixture.completion?.strideWords !== 16
    || fixture.completion?.offsetWords !== 15 || fixture.completion?.value !== 0x73747031
    || report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== count
    || !Array.isArray(report.words) || report.words.length !== count * 16) throw Error('Historical fixture/report identity');
  const packet = new Float32Array(logical), view = new DataView(input.buffer, input.byteOffset, logical * 4);
  for (let i = 0; i < logical; i++) packet[i] = view.getFloat32(i * 4, true);
  const radius = 6371000, generation = sha(input), start = performance.now();
  const bounds = preparePlanetSectorHeightBounds(packet, { radius, generation });
  const boundsMillis = performance.now() - start;
  const rows = [], wordView = new DataView(new ArrayBuffer(4));
  const float = word => { wordView.setUint32(0, word, true); return wordView.getFloat32(0, true); };
  let checkedCells = 0;
  for (let i = 0; i < count; i++) {
    const words = report.words.slice(i * 16, i * 16 + 16);
    if (words.some(value => !Number.isInteger(value) || value < 0 || value > 0xffffffff)
      || words[12] !== i || words[15] !== 0x73747031) throw Error(`Historical completion row ${i}`);
    const height = float(words[0]), lat = float(words[2]), lon = float(words[3]);
    if (![height, lat, lon].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Error(`Historical numeric row ${i}`);
    for (const level of [0, 4, 12, 20, 30]) {
      const range = bounds.query(cellAt(lat, lon, level));
      if (height < range.minimum || height > range.maximum) throw Error(`Source enclosure excludes row ${i} level ${level}: ${height} outside ${range.minimum}..${range.maximum}`);
      checkedCells++;
    }
    rows.push({ height, lat, lon });
  }
  const cookStart = performance.now();
  const cover = createPlanetSectorCover({ packet, radius, generation,
    refine: [cellAt(rows[0].lat, rows[0].lon, 16)] });
  const coverMillis = performance.now() - cookStart;
  let visitedNodes = 0, maximumVisitedNodes = 0;
  for (const { height, lat, lon } of rows) {
    const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
    const d = { x: Math.cos(a) * Math.sin(b), y: Math.sin(a), z: Math.cos(a) * Math.cos(b) };
    const result = queryPlanetSectorCover(cover, {
      origin: Object.fromEntries(Object.entries(d).map(([axis, value]) => [axis, value * (radius + height + 100)])),
      direction: Object.fromEntries(Object.entries(d).map(([axis, value]) => [axis, -value])), maxT: 200,
    });
    if (!result.candidates.some(candidate => candidate.intervals.some(([lo, hi]) => lo <= 100 && hi >= 100))) throw Error('Hierarchy excludes historical surface witness');
    visitedNodes += result.visitedNodes; maximumVisitedNodes = Math.max(maximumVisitedNodes, result.visitedNodes);
  }
  return { schema: 1, status: 'PASS', inputSHA256: Object.fromEntries(names.map((name, i) => [name, sha(bytes[i])])),
    historicalSourceRevision: receipt.sourceRevision, upstreamRecordingSHA256: receipt.packetSHA256,
    sourceVersion: bounds.version, logicalFloats: logical, bindingPaddingBytes: 64,
    historicalGpuRows: count, checkedCells, indexBytes: bounds.indexBytes, boundsMillis, coverMillis,
    leaves: cover.sectors.length, nodes: cover.nodes.length, meanVisitedNodes: visitedNodes / count, maximumVisitedNodes,
    gpuAdmitted: false,
    scope: 'CPU source enclosure and curved hierarchy against historical GPU height/lat/lon witnesses. Independent input hashes; upstream hash is NOT relief.bin hash. No fresh GPU dispatch, immutable source/report linkage proof, full shader correspondence, scene image, startup or FPS acceptance.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, output, ...extra] = process.argv.slice(2);
  if (!directory || !output || extra.length) throw Error('Expected historical fixture directory and output JSON');
  const result = await probePlanetSectorSource(resolve(directory));
  await writeFile(resolve(output), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
}
