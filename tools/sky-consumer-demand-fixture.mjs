import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createSpecularSkyDemandWGSL, decodeSkyConsumerDemand } from '../shaders/webgpu/sky-consumer-demand.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
export async function buildSkyDemandFixture() {
  const { manifest, ray } = await loadRayTransport('specular');
  const graph = manifest.buildSpecularTransportWGSL(ray, { primaryWater: false });
  const source = createSpecularSkyDemandWGSL(graph);
  // One workgroup permits an output marker after the real global reductions,
  // without pretending a workgroup barrier synchronizes multiple workgroups.
  const code = source.replace('    atomicAdd(&totals.invalid, partial[0].w);',
    `    atomicAdd(&totals.invalid, partial[0].w);
    fixtureOutput[0] = atomicLoad(&totals.pixels);
    fixtureOutput[1] = atomicLoad(&totals.eligible);
    fixtureOutput[2] = atomicLoad(&totals.sky);
    fixtureOutput[3] = atomicLoad(&totals.invalid);
    fixtureOutput[4] = 0x51c0ffeeu;`)
    + '\n@group(0) @binding(3) var<storage, read_write> fixtureOutput: array<u32>;\n';
  const records = new Float32Array(63 * 96); records.fill(NaN);
  for (let i = 0; i < 63; i++) {
    const type = i % 6, start = i * 96;
    records[start] = type === 0 ? 0 : 1;
    if (type !== 0) records[start + 4] = type === 1 ? 0 : 1;
    if (type >= 2) records[start + 60] = [-1, 1, -1e-7, 0][type - 2];
  }
  const fixture = { schema: 1, entryPoint: 'skyDemandMain', code,
    buffers: [{ id: 'scan', path: 'scan.bin', kind: 'uniform' },
      { id: 'records', path: 'records.bin', kind: 'storage' },
      { id: 'totals', path: 'zero.bin', kind: 'storage' },
      { id: 'output', size: 20, kind: 'storage' }],
    groups: [[{ binding: 0, buffer: 'scan' }, { binding: 1, buffer: 'records' },
      { binding: 2, buffer: 'totals' }, { binding: 3, buffer: 'output' }]],
    dispatch: [1, 1, 1], output: 'output', outputBytes: 20,
    completion: { strideWords: 5, offsetWords: 4, value: 0x51c0ffee } };
  const omitted = { ...fixture, entryPoint: 'omitSkyDemand',
    code: code + `\n@compute @workgroup_size(64) fn omitSkyDemand() {
      // Retain the same inferred resource layout without producing a result.
      if (scan.count == 0xfffffffeu) {
        fixtureOutput[0] = records[0] + atomicLoad(&totals.pixels);
      }
    }\n` };
  const invalid = records.slice(); invalid[2 * 96 + 60] = NaN;
  const bad = { ...fixture, buffers: fixture.buffers.map(b => b.id === 'records' ? { ...b, path: 'invalid-records.bin' } : b) };
  const receipt = { scope: 'Controlled 63-record shared Specular demand kernel; not actual game workload/FPS',
    sourceSha256: hash(source), executedSha256: hash(code), recordsSha256: hash(new Uint8Array(records.buffer)),
    expected: { pixels: 63, eligible: 41, sky: 21, surface: 20 }, invalidExpected: [63, 41, 20, 1] };
  return { fixture, omitted, invalid: bad, receipt, inputs: { 'scan.bin': new Uint32Array([63, 0, 0, 0]),
    'records.bin': records, 'zero.bin': new Uint32Array(4), 'invalid-records.bin': invalid } };
}

export async function stageSkyDemandFixture(directory) {
  const built = await buildSkyDemandFixture();
  await mkdir(directory, { recursive: true });
  for (const [name, bytes] of Object.entries(built.inputs))
    await writeFile(resolve(directory, name), new Uint8Array(bytes.buffer));
  for (const name of ['fixture', 'omitted', 'invalid', 'receipt'])
    await writeFile(resolve(directory, name + '.json'), JSON.stringify(built[name], null, 2));
  return built.receipt;
}

export async function analyzeSkyDemandFixture(directory) {
  const read = async name => JSON.parse(await readFile(resolve(directory, name), 'utf8'));
  const built = await buildSkyDemandFixture();
  for (const name of ['fixture', 'omitted', 'invalid', 'receipt']) {
    if (JSON.stringify(await read(name + '.json')) !== JSON.stringify(built[name]))
      throw Error('Sky demand executed fixture provenance changed: ' + name);
  }
  for (const [name, bytes] of Object.entries(built.inputs)) {
    if (hash(await readFile(resolve(directory, name))) !== hash(new Uint8Array(bytes.buffer)))
      throw Error('Sky demand executed input provenance changed: ' + name);
  }
  const receipt = built.receipt, report = await read('report.json');
  if (report.status !== 'PASS' || report.errors.length || report.completionRecords !== 1
      || report.words.length !== 5 || report.words[4] !== 0x51c0ffee)
    throw Error('Sky demand GPU report/completion failure');
  const counts = decodeSkyConsumerDemand(Uint32Array.from(report.words.slice(0, 4)), 63);
  if (JSON.stringify(counts) !== JSON.stringify(receipt.expected)) throw Error('Sky demand count mismatch');
  const omitted = await read('omitted-report.json'), invalid = await read('invalid-report.json');
  if (omitted.status === 'PASS' || omitted.words.length !== 5 || omitted.words.some(w => w !== 0xa5a5a5a5)
      || omitted.errors.some(error => !error.startsWith('Completion marker mismatch')))
    throw Error('Omitted demand producer was not detected');
  if (invalid.status !== 'PASS' || invalid.errors.length || JSON.stringify(invalid.words.slice(0, 4)) !== JSON.stringify(receipt.invalidExpected))
    throw Error('Invalid demand input control mismatch');
  let detected = false;
  try { decodeSkyConsumerDemand(Uint32Array.from(invalid.words.slice(0, 4)), 63); } catch { detected = true; }
  if (!detected) throw Error('Invalid demand input accepted');
  return { counts, omittedDetected: true, invalidDetected: true, adapter: report.adapter, compileMillis: report.compileMillis,
    scope: receipt.scope };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, directory] = process.argv.slice(2);
  if (!['stage', 'analyze'].includes(mode) || !directory) throw Error('Usage: sky-consumer-demand-fixture stage|analyze <directory>');
  console.log(JSON.stringify(await (mode === 'stage' ? stageSkyDemandFixture : analyzeSkyDemandFixture)(resolve(directory)), null, 2));
}
