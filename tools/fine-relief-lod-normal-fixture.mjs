import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod, createFineReliefLodSamplingPacket } from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineReliefLodNormalWGSL } from '../shaders/webgpu/fine-relief-lod-normal.mjs';
import { referenceFineReliefLodNormal } from './candidates/fine-relief-lod-normal-reference.mjs';

export async function createFineReliefLodNormalFixture(out) {
  if (!path.isAbsolute(out)) throw Error('Absolute new output directory required');
  await mkdir(out);
  const loaded = await loadReliefLodSource(), f = Math.fround;
  const west = loaded.x * 5 - 180, north = 90 - loaded.y * 5, queries = [];
  // Avoid bilinear knots: the oracle is a symmetric F64 geometric difference.
  for (const south of [.17349, .29183, .74371, 2.11112, 5.234, 9.521, 9.812, 9.9267, 10.1745]) {
    for (const east of [.17349, .29183, .74371, 2.11112, 5.234, 9.521, 9.812, 9.9267, 10.1745]) {
      queries.push([f(north - south), f(west + east)]);
    }
  }
  for (const lat of [-89.99, -89.96, -89.9, -60.12345, -30.12345, .12345, 30.12345, 60.12345, 89.9, 89.96, 89.99]) {
    for (const lon of [-180, -179.87345, -120.12345, -.12345, 60.12345, 179.87345, 180]) queries.push([f(lat), f(lon)]);
  }
  queries.push([90, 0], [-90, 0], [NaN, 0], [Infinity, 0], [0, Infinity], [91, 0], [0, 181]);
  const bytes = Buffer.alloc(queries.length * 8);
  queries.forEach((q, i) => q.forEach((v, j) => bytes.writeFloatLE(v, i * 8 + j * 4)));
  const write = (name, data) => writeFile(path.join(out, name), data, { flag: 'wx' });
  await write('queries.bin', bytes);
  const radius = loaded.radius, normalSource = createFineReliefLodNormalWGSL();
  const shader = (source, component) => '@group(0) @binding(0) var<storage, read> globalRelief: array<f32>;\n'
      + source + `
@group(0) @binding(1) var<storage, read> queries: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> output: array<vec2f>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < arrayLength(&queries)) {
    let normal = fineLodNormal(queries[id.x], ${radius}.0);
    output[id.x] = vec2f(normal.${component}, normal.w);
  }
}
`;
  for (const component of ['x', 'y', 'z']) await write(`normal-${component}.wgsl`, shader(normalSource, component));
  const cases = [], schema = 'air-fine-relief-lod-sampling-probe-v1';
  let firstX;
  for (const levelIndex of [0, 1, 5, 10]) {
    const cooked = await createReliefLodAsset(loaded.source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
    const render = await createFineReliefRenderLod(loaded.field, asset);
    const packet = createFineReliefLodSamplingPacket(render).words, packetFile = `level-${levelIndex}.bin`;
    await write(packetFile, new Uint8Array(packet.buffer));
    const reference = queries.map(([lat, lon]) => referenceFineReliefLodNormal(render.sampleHeight, lat, lon, radius));
    for (const [axis, component] of ['x', 'y', 'z'].entries()) {
      const expected = reference.map(row => ({ height: row[axis], valid: row[3], tolerance: row[3] ? .0005 : 0 }));
      const name = `level-${levelIndex}-${component}.json`;
      await write(name, JSON.stringify({ schema, shaderFile: `normal-${component}.wgsl`, packetFile,
        queriesFile: 'queries.bin', expected }));
      cases.push(name);
      if (!levelIndex && component === 'x') firstX = { schema, shaderFile: 'normal-x.wgsl', packetFile,
        queriesFile: 'queries.bin', expected };
    }
    if (!levelIndex) {
      const invalid = queries.map(() => ({ height: 0, valid: 0, tolerance: 0 }));
      for (const [name, bad] of [['truncated', packet.slice(0, 20)],
        ['nan-parent', (() => { const p = packet.slice(); p.fill(NaN, 16, p[15]); return p; })()]]) {
        await write(`${name}.bin`, new Uint8Array(bad.buffer));
        await write(`${name}.json`, JSON.stringify({ ...firstX, packetFile: `${name}.bin`, expected: invalid }));
        cases.push(`${name}.json`);
      }
    }
  }
  const reversed = normalSource.replace('let n = up - north * slopes.x - east * (slopes.y / c);',
    'let n = up + north * slopes.x + east * (slopes.y / c);');
  if (reversed === normalSource) throw Error('Normal sign control not generated');
  await write('reversed-slope.wgsl', shader(reversed, 'x'));
  await write('reversed-slope.json', JSON.stringify({ ...firstX, shaderFile: 'reversed-slope.wgsl' }));
  const omitted = normalSource.replace(' + (fine - parent.x) * weightGradient', '');
  if (omitted === normalSource) throw Error('Blend derivative control not generated');
  await write('omitted-blend.wgsl', shader(omitted, 'x'));
  await write('omitted-blend.json', JSON.stringify({ ...firstX, shaderFile: 'omitted-blend.wgsl' }));
  const report = { status: 'generated-not-GPU-accepted', source: loaded.provenance, radius,
    scope: 'actual global/fine analytic normal versus independent F64 parametric finite differences; no root/RHI/game admission',
    queryCount: queries.length, comparisonTolerance: .0005, cases,
    negativeControls: ['reversed-slope.json', 'omitted-blend.json'] };
  await write('inputs.json', JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await createFineReliefLodNormalFixture(process.argv[2]), null, 2));
}
