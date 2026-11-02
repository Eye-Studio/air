import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { createPlanetScreenErrorPlan } from '../engine/terrain/planet-screen-error.mjs';
import { createPlanetScreenErrorCover } from '../engine/terrain/planet-screen-error-cover.mjs';
import { preparePlanetSectorHeightBounds } from '../engine/terrain/planet-sector-height-bounds.mjs';

const radius = 6371000;
const view = (height, tangent = false) => ({ position: { x: 0, y: 0, z: radius + height },
  forward: tangent ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 });
const flat = { generation: 'flat-primary-only', radius, query: () => ({ generation: 'flat-primary-only', minimum: 0, maximum: 0 }) };
const [destination, inputDirectory, ...extra] = process.argv.slice(2);
if (!destination || extra.length) throw Error('Expected new report path and optional captured-input directory');
const rows = [];
for (const height of [2, 200000, 10000000]) {
  const cover = createPlanetScreenErrorCover({ source: flat, relief: { verticalCrs: 3855, sampleHeight: () => 0 },
    views: [view(height, height === 2)] });
  rows.push({ heightMeters: height, meshes: cover.meshes.length, triangles: cover.meshes.reduce((n, m) => n + m.indices.length / 3, 0),
    payloadBytes: cover.payloadBytes, maxLevel: Math.max(...cover.plan.cells.map(c => c.level)),
    maximumPixelError: cover.screenError.maximumPixelError, sourceQueries: cover.screenError.sourceQueries,
    gpuAdmitted: cover.gpuAdmitted });
}
let captured = null;
if (inputDirectory) {
  const directory = resolve(inputDirectory), receipt = JSON.parse(await readFile(join(directory, 'receipt.json')));
  const bytes = await readFile(join(directory, 'relief.bin'));
  const inputSHA256 = createHash('sha256').update(bytes).digest('hex');
  if (inputSHA256 !== '13691c932b8f4b8846a9dcc481e84d13737f4647918d53488b89388cad878bbe'
    || receipt.capability?.floatCount !== 2958429 || bytes.length !== 2958429 * 4 + 64) throw Error('Recorded GPU packet identity');
  const packet = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + 2958429 * 4));
  const source = preparePlanetSectorHeightBounds(packet, { radius, generation: 'recorded-v3' });
  captured = { inputSHA256, logicalFloats: packet.length, pointCount: source.pointCount, indexBytes: source.indexBytes };
  try {
    const plan = createPlanetScreenErrorPlan({ source, views: [view(200000)] });
    Object.assign(captured, { outcome: 'planned', meshes: plan.plan.cells.length, maximumPixelError: plan.maximumPixelError });
  } catch (error) {
    if (!(error instanceof RangeError) || !/budget/.test(error.message)) throw error;
    Object.assign(captured, { outcome: 'canonical-fallback-required', reason: error.message });
  }
}
const result = { schema: 1, scope: 'CPU primary projected positional geometry only; no GPU image, shadow/normal/physics certificate or FPS',
  flat: rows, captured, limits: { pixelError: .75, cells: 16, maxLeaves: 512 },
  runtimeEnabled: false };
await writeFile(resolve(destination), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
