import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reliefLodAdvance } from '../engine/terrain/relief-lod-advance.mjs';
import { createReliefLodAdvanceWGSL } from '../shaders/webgpu/relief-lod-advance.mjs';

const keys = ['radialHeightMinM', 'radialHeightMaxM', 'heightEstimateM', 'heightErrorM',
  'fieldLipschitzUpperBound', 'raySpeedUpperBound', 'maxDistanceM', 'domainDistanceM'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function createReliefLodAdvanceFixture(out) {
  if (!path.isAbsolute(out)) throw Error('Absolute new output directory required');
  await mkdir(out);
  const cases = [], base = [1000, 1001, 500, 1, 2, 1, 10000, 10000];
  cases.push(base, [1000, 1001, 1000, 1, 2, 1, 10000, 10000],
    [-2, -1, 0, 0, 1, 1, 100, 100], [10, 10, 0, 0, 1, 1, 0, 100],
    [10, 10, 0, 0, 1, 1, 100, 0], [10, 10, 0, 0, 1, 1, 2 ** -149, 100],
    [10, 10, 0, 0, 1, 1, 2 ** -126, 100], [2 ** 60, 2 ** 60, 0, 0, 1, 2 ** -20, 2 ** 60, 2 ** 60]);
  for (let slot = 0; slot < 8; slot++) for (const poison of [NaN, Infinity, -Infinity]) {
    const row = [...base]; row[slot] = poison; cases.push(row);
  }
  for (const [slot, value] of [[0, 1e30], [1, -1001], [3, -1], [4, .5], [4, 2e6],
    [5, 0], [5, 2e6], [6, -1], [7, -1]]) {
    const row = [...base]; row[slot] = value; cases.push(row);
  }
  let seed = 0x4c4f4441;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 800; i++) {
    const radial = (random() - .15) * 1e7, estimate = (random() - .5) * 20000;
    cases.push([radial, radial + random() * 100, estimate, random() * 1000,
      1 + random() * 10, .1 + random() * 4, random() * 1e7, random() * 1e7]);
  }
  const rows = cases.map(row => row.map(Math.fround));
  const bytes = Buffer.alloc(rows.length * 32), queries = Buffer.alloc(rows.length * 8);
  rows.forEach((row, i) => row.forEach((n, j) => bytes.writeFloatLE(n, i * 32 + j * 4)));
  const reference = rows.map(row => reliefLodAdvance(Object.fromEntries(keys.map((key, j) => [key, row[j]]))));
  const status = row => row.kind === 'advance' ? 2 : row.kind === 'uncertain' ? 1 : 0;
  const shader = component => `
@group(0) @binding(0) var<storage, read> values: array<f32>;
@group(0) @binding(1) var<storage, read> queries: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> output: array<vec2f>;
${createReliefLodAdvanceWGSL()}
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&queries)) { return; }
  let at = id.x * 8u + u32(queries[id.x].x);
  let sample = reliefLodAdvance(vec2f(values[at], values[at + 1u]), values[at + 2u],
    values[at + 3u], values[at + 4u], values[at + 5u], values[at + 6u], values[at + 7u]);
  ${component === 'distance' ? 'output[id.x] = vec2f(sample.x, select(0.0, 1.0, sample.y > 0.0));'
    : 'output[id.x] = vec2f(sample.y, 1.0);'}
}
`;
  const distanceExpected = reference.map((r, i) => {
    const row = rows[i], valid = +(r.kind !== 'invalid');
    if (r.kind !== 'advance') return { height: 0, valid, tolerance: 0 };
    const exactLimit = Math.min((row[0] - row[2] - row[3]) / (row[4] * row[5]), row[6], row[7]);
    const slack = exactLimit - r.distanceM;
    // If a cap is active it is already an exact uploaded F32 number, not rounded arithmetic.
    const capped = r.distanceM === row[6] || r.distanceM === row[7];
    return { height: r.distanceM, valid, tolerance: capped ? 0 : Math.min(Math.abs(r.distanceM) * 1e-6, slack / 4) };
  });
  const write = (name, bytes) => writeFile(path.join(out, name), bytes, { flag: 'wx' });
  const schema = 'air-relief-lod-advance-probe-v1';
  await write('values.bin', bytes); await write('queries.bin', queries);
  for (const component of ['distance', 'status']) {
    await write(`${component}.wgsl`, shader(component));
    await write(`${component}.json`, JSON.stringify({ schema, shaderFile: `${component}.wgsl`,
      packetFile: 'values.bin', queriesFile: 'queries.bin', expected: component === 'distance' ? distanceExpected
        : reference.map(r => ({ height: status(r), valid: 1, tolerance: 0 })) }));
  }
  const mutant = shader('status').replace('if (!(lower > 0.0))', 'if (false)')
    .replace('let step = lower /', 'let step = abs(lower) /');
  if (mutant === shader('status')) throw Error('Outside-guard mutant not generated');
  await write('absolute-inside-step.wgsl', mutant);
  await write('absolute-inside-step.json', JSON.stringify({ schema, shaderFile: 'absolute-inside-step.wgsl',
    packetFile: 'values.bin', queriesFile: 'queries.bin', expected: reference.map(r => ({ height: status(r), valid: 1, tolerance: 0 })) }));
  const missingSpeed = shader('distance').replace('(lipschitz * speed)', 'lipschitz');
  if (missingSpeed === shader('distance')) throw Error('Ray speed control not generated');
  await write('missing-ray-speed.wgsl', missingSpeed);
  await write('missing-ray-speed.json', JSON.stringify({ schema, shaderFile: 'missing-ray-speed.wgsl',
    packetFile: 'values.bin', queriesFile: 'queries.bin', expected: distanceExpected }));
  const report = { scope: 'conditional interval-based forward step, no world-error/root/RHI/FPS acceptance',
    count: rows.length, cases: ['distance.json', 'status.json'],
    negativeControls: ['absolute-inside-step.json', 'missing-ray-speed.json'],
    valuesSha256: hash(bytes), queriesSha256: hash(queries),
    statusCounts: { advance: reference.filter(r => r.kind === 'advance').length,
      uncertain: reference.filter(r => r.kind === 'uncertain').length, invalid: reference.filter(r => r.kind === 'invalid').length } };
  await write('inputs.json', JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await createReliefLodAdvanceFixture(process.argv[2]), null, 2));
}
