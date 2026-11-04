import { mkdir, lstat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset, createReliefLodGpuPacket } from '../engine/terrain/relief-lod-asset.mjs';
import { createReliefLodSamplerWGSL } from '../shaders/webgpu/relief-lod-sampler.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const f = Math.fround;
function reference(grid, u, v) {
  if (![u, v].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return 0;
  const x = f(u * (grid.width - 1)), y = f(v * (grid.height - 1));
  const ix = Math.min(Math.floor(x), grid.width - 2), iy = Math.min(Math.floor(y), grid.height - 2);
  const a = f(x - ix), b = f(y - iy), h = grid.heights, at = iy * grid.width + ix;
  const row = offset => f(f(h[offset] * f(1 - a)) + f(h[offset + 1] * a));
  return f(f(row(at) * f(1 - b)) + f(row(at + grid.width) * b));
}

export async function createReliefLodSamplerFixture({ out } = {}) {
  if (!out || !path.isAbsolute(out)) throw Error('Supply --out=<new absolute directory>');
  for (let current = path.dirname(path.resolve(out)); ; current = path.dirname(current)) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
    if (current === path.dirname(current)) break;
  }
  await mkdir(out);
  const { source, provenance } = await loadReliefLodSource();
  const queries = [];
  for (let y = 0; y <= 10; y++) for (let x = 0; x <= 12; x++) queries.push([f(x / 12), f(y / 10)]);
  queries.push([f(.1234567), f(.8765432)], [f(.49999997), f(.50000006)],
    [-.01, .5], [1.01, .5], [NaN, .3], [Infinity, .3], [-Infinity, .3]);
  const queryBytes = Buffer.alloc(queries.length * 8);
  queries.forEach((uv, i) => uv.forEach((n, j) => queryBytes.writeFloatLE(n, i * 8 + j * 4)));
  // The oracle uses exactly the uploaded f32 coordinates.
  queries.forEach((uv, i) => uv.forEach((_, j) => { uv[j] = queryBytes.readFloatLE(i * 8 + j * 4); }));
  const shader = createReliefLodSamplerWGSL() + `
@group(0) @binding(1) var<storage, read> lodQueries: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> lodOutput: array<vec2f>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&lodQueries)) { return; }
  lodOutput[id.x] = reliefLodSample(lodQueries[id.x]);
}
`;
  const write = (file, bytes) => writeFile(path.join(out, file), bytes, { flag: 'wx' });
  await write('sampler.wgsl', shader); await write('queries.bin', queryBytes);
  const report = { schema: 'air-relief-lod-sampler-inputs-v1', status: 'generated-not-GPU-accepted',
    provenance, shaderSha256: sha(shader), queriesSha256: sha(queryBytes), queryCount: queries.length,
    reference: 'explicit-f32-operation-bilinear-with-local-roundoff-tolerance', cases: [] };
  let firstExpected;
  for (const levelIndex of [0, 1, 5, 10]) {
    const produced = await createReliefLodAsset(source, { levelIndex });
    if (produced.sourceGeneration !== provenance.sourceHeightSha256) throw Error('Actual source generation mismatch');
    const asset = await decodeReliefLodAsset(produced.bytes, produced), packet = createReliefLodGpuPacket(asset);
    const grid = { width: asset.width, height: asset.height, heights: asset.heights };
    let maxHeight = 1;
    for (const value of grid.heights) maxHeight = Math.max(maxHeight, Math.abs(value));
    const expected = queries.map(([u, v]) => {
      const valid = +[u, v].every(n => Number.isFinite(n) && n >= 0 && n <= 1);
      return { height: valid ? reference(grid, u, v) : 0, valid,
        tolerance: valid ? Math.max(.00001, 8 * 2 ** -23 * maxHeight) : 0 };
    });
    const stem = `level-${levelIndex}`, packetFile = `${stem}.gpu.bin`;
    const fixture = { schema: 'air-relief-lod-sampler-probe-v1', shaderFile: 'sampler.wgsl',
      packetFile, queriesFile: 'queries.bin', expected };
    await write(`${stem}.airlod`, produced.bytes); await write(packetFile, packet);
    await write(`${stem}.json`, JSON.stringify(fixture, null, 2) + '\n');
    report.cases.push({ fixture: `${stem}.json`, width: asset.width, height: asset.height,
      artifactSha256: produced.artifactSha256, packetSha256: sha(packet), packetBytes: packet.length,
      sourceGeneration: produced.sourceGeneration, expectedCount: expected.length });
    if (levelIndex === 10) {
      const bad = packet.slice(); new DataView(bad.buffer).setFloat32(64, NaN, true);
      await write('nan-height.gpu.bin', bad);
      await write('nan-height.json', JSON.stringify({ ...fixture, packetFile: 'nan-height.gpu.bin',
        expected: expected.map(() => ({ height: 0, valid: 0, tolerance: 0 })) }, null, 2) + '\n');
      report.cases.push({ fixture: 'nan-height.json', packetSha256: sha(bad), expectedCount: expected.length });
    }
    if (!levelIndex) {
      firstExpected = expected;
      const bad = packet.slice(); new DataView(bad.buffer).setUint32(4, 99, true);
      for (const [name, bytes] of [['bad-abi', bad], ['truncated', packet.slice(0, 20)]]) {
        await write(`${name}.gpu.bin`, bytes);
        await write(`${name}.json`, JSON.stringify({ ...fixture, packetFile: `${name}.gpu.bin`,
          expected: expected.map(() => ({ height: 0, valid: 0, tolerance: 0 })) }, null, 2) + '\n');
        report.cases.push({ fixture: `${name}.json`, packetSha256: sha(bytes), expectedCount: expected.length });
      }
    }
  }
  const poisonShader = shader.replace('lodOutput[id.x] = reliefLodSample(lodQueries[id.x]);',
    'let sample = reliefLodSample(lodQueries[id.x]); if (sample.y < -1.0) { lodOutput[id.x] = sample; }');
  if (poisonShader === shader) throw Error('Omitted-store control was not generated');
  await write('omitted-store.wgsl', poisonShader);
  await write('omitted-store.json', JSON.stringify({ schema: 'air-relief-lod-sampler-probe-v1',
    shaderFile: 'omitted-store.wgsl', packetFile: 'level-0.gpu.bin', queriesFile: 'queries.bin',
    expected: firstExpected }, null, 2) + '\n');
  report.negativeControl = { fixture: 'omitted-store.json', shaderSha256: sha(poisonShader), mustFail: true };
  await write('inputs.json', JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const match = process.argv.slice(2).join(' ').match(/^--out=(.+)$/);
  if (!match) throw Error('Expected --out=<new absolute directory>');
  console.log(JSON.stringify(await createReliefLodSamplerFixture({ out: match[1] }), null, 2));
}
