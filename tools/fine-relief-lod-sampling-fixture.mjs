import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createFineRelief, fineReliefSourceSnapshot } from '../engine/terrain/fine-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod, createFineReliefLodSamplingPacket } from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineReliefLodSamplingWGSL, createFineReliefLodGeographicSamplingWGSL } from '../shaders/webgpu/fine-relief-lod-sampling.mjs';

export async function createFineReliefLodSamplingFixture(out, { realParent = false } = {}) {
  if (!path.isAbsolute(out)) throw Error('Absolute new output directory required');
  await mkdir(out);
  const loaded = await loadReliefLodSource();
  // Actual ETOPO fine data, explicit constant parent isolates the new fine layer.
  const parent = realParent ? loaded.base : decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
  const field = realParent ? loaded.field : createFineRelief(parent, loaded.tileBytes, loaded);
  const source = fineReliefSourceSnapshot(field), queries = [], f = Math.fround;
  const west = loaded.x * 5 - 180, north = 90 - loaded.y * 5;
  for (const south of [-.01, 0, .0001, .25, .5, 1, 5, 9.5, 9.75, 9.9999, 10, 10.01]) {
    for (const east of [-.01, 0, .0001, .25, .5, 1, 5, 9.5, 9.75, 9.9999, 10, 10.01]) {
      queries.push([f(north - south), f(west + east)]);
    }
  }
  if (realParent) {
    for (const lat of [-90, -89.9999, -89.916667, -89.9, -60, -30, 0, 30, 60, 89.9, 89.916667, 89.9999, 90]) {
      for (const lon of [-180, -179.9999, -120, -60, 0, 60, 120, 179.9999, 180]) queries.push([f(lat), f(lon)]);
    }
  }
  queries.push([NaN, 0], [Infinity, 0], [0, Infinity], [91, 0], [0, 181]);
  const bytes = Buffer.alloc(queries.length * 8);
  queries.forEach((q, i) => q.forEach((v, j) => bytes.writeFloatLE(v, i * 8 + j * 4)));
  const sample = realParent ? 'fineLodGeographicSample(queries[id.x])' : 'fineLodSample(queries[id.x], 100.0)';
  const shader = '@group(0) @binding(0) var<storage, read> globalRelief: array<f32>;\n'
    + (realParent ? createFineReliefLodGeographicSamplingWGSL() : createFineReliefLodSamplingWGSL()) + `
@group(0) @binding(1) var<storage, read> queries: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> output: array<vec2f>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < arrayLength(&queries)) { output[id.x] = ${sample}; }
}
`;
  const write = (name, value) => writeFile(path.join(out, name), value, { flag: 'wx' });
  await write('sampling.wgsl', shader); await write('queries.bin', bytes);
  const cases = [], schema = 'air-fine-relief-lod-sampling-probe-v1';
  const invalid = queries.map(() => ({ height: 0, valid: 0, tolerance: 0 }));
  for (const levelIndex of [0, 1, 5, 10]) {
    const cooked = await createReliefLodAsset(source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
    const render = await createFineReliefRenderLod(field, asset);
    const packet = createFineReliefLodSamplingPacket(render).words;
    const expected = queries.map(([lat, lon]) => {
      const valid = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
      return { height: valid ? render.sampleHeight(lat, lon) : 0, valid: +valid, tolerance: valid ? .1 : 0 };
    });
    const name = `level-${levelIndex}`, packetFile = `${name}.bin`;
    const fixture = { schema, shaderFile: 'sampling.wgsl', packetFile, queriesFile: 'queries.bin', expected };
    await write(packetFile, new Uint8Array(packet.buffer));
    await write(`${name}.json`, JSON.stringify(fixture)); cases.push(`${name}.json`);
    if (levelIndex === 10) {
      for (const [name, mutate] of [
        ['bad-version', p => { p[0] = 1; return p; }],
        ['bad-offset', p => { p[9] = Infinity; return p; }],
        ['nan-width', p => { p[10] = NaN; return p; }],
        ['nan-descriptor', p => { p[p[15] + 4] = NaN; return p; }],
        ['truncated', p => p.slice(0, 20)],
        ...(realParent ? [
          ['nan-parent', p => { p.fill(NaN, 16, p[15]); return p; }],
          ['nan-pole', p => { p[7] = NaN; return p; }],
          ['bad-parent-size', p => { p[2] = Infinity; return p; }],
        ] : []),
      ]) {
        const bad = mutate(packet.slice());
        await write(`${name}.bin`, new Uint8Array(bad.buffer));
        await write(`${name}.json`, JSON.stringify({ ...fixture, packetFile: `${name}.bin`, expected: invalid }));
        cases.push(`${name}.json`);
      }
      const bad = packet.slice(); bad[bad[9]] = NaN;
      const nanExpected = expected.map((v, i) => {
        const [lat, lon] = queries[i];
        const east = lon - west, south = north - lat;
        return v.valid && east > 0 && east < 10 && south > 0 && south < 10 ? invalid[i] : v;
      });
      await write('nan-height.bin', new Uint8Array(bad.buffer));
      await write('nan-height.json', JSON.stringify({ ...fixture, packetFile: 'nan-height.bin', expected: nanExpected }));
      cases.push('nan-height.json');
    }
    if (levelIndex === 0) {
      const poison = shader.replace(`output[id.x] = ${sample};`,
        `let sample = ${sample}; if (sample.y < -1.0) { output[id.x] = sample; }`);
      if (poison === shader) throw Error('Negative control not generated');
      await write('omitted-store.wgsl', poison);
      await write('omitted-store.json', JSON.stringify({ ...fixture, shaderFile: 'omitted-store.wgsl' }));
    }
  }
  const report = { status: 'generated-not-GPU-accepted', source: loaded.provenance,
    scope: realParent ? 'actual global parent plus actual fine heights; not game integration'
      : 'actual fine heights, constant parent supplied by caller; not global parent GPU sampling or game integration',
    reference: 'CPU F64 geographic blend at uploaded F32 coordinates, 0.1m comparison tolerance; not GPU error certificate',
    queryCount: queries.length, cases, negativeControl: 'omitted-store.json' };
  await write('inputs.json', JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  console.log(JSON.stringify(await createFineReliefLodSamplingFixture(out, { realParent: process.argv[3] === '--real-parent' }), null, 2));
}
