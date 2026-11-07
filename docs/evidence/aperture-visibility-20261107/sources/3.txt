// Explicit optional export only. Never adds the optical producer to cold startup.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';

export const profiles = Object.freeze([
  { id: 'full', params: { maxSpheres: 32 } },
  { id: 'lab', params: { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: true } },
  { id: 'world-dry', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false } },
  { id: 'world-dry-relief', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false,
    lineLighting: false, globalRelief: true, reliefSourceCapability: 'overview-v1' } },
  { id: 'world-water', params: { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: false } },
]);

export async function exportApertureVisibility(output) {
  if (!isAbsolute(output)) throw RangeError('Require absolute NEW output directory');
  await mkdir(output);
  const { ray, manifest } = await loadRayTransport('glass'), records = [];
  for (const profile of profiles) {
    const source = manifest.buildRayPassWGSL(ray, 'apertureVisibility', profile.params);
    const file = `${profile.id}.wgsl`;
    await writeFile(join(output, file), source, { flag: 'wx' });
    records.push({ ...profile, file, bytes: Buffer.byteLength(source),
      sha256: createHash('sha256').update(source).digest('hex') });
  }
  const result = { schemaVersion: 1, entryPoint: 'apertureVisibilityMain', workgroupSize: [8, 8, 1],
    sample: { group: 2, binding: 0, bytes: 16, fields: ['lensX', 'lensY', 'enabled', 'reservedZero'] },
    demand: { group: 2, binding: 1, format: 'r32uint', coordinates: 'view-local ceil(width/8), ceil(height/8)', bit: 0 },
    outputs: { group: 1, formats: ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'],
      separateFromOrdinaryPrimary: true, inactivePixelsUntouched: true },
    records, runtimeActivated: false, radianceProduced: false, scope: 'Shared unshaded aperture visibility exports only' };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  return result;
}
export async function validateApertureVisibility(output, validator) {
  if (!isAbsolute(output) || !isAbsolute(validator)) throw RangeError('Require absolute export and Naga executable paths');
  const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'));
  const records = [];
  if (manifest.records.length !== profiles.length) throw Error('Incomplete aperture export');
  for (const [i, record] of manifest.records.entries()) {
    if (record.id !== profiles[i].id || record.file !== `${record.id}.wgsl`) throw Error('Unexpected aperture export path/order');
    const source = await readFile(join(output, record.file));
    if (source.length !== record.bytes || createHash('sha256').update(source).digest('hex') !== record.sha256)
      throw Error('Aperture source hash mismatch');
    const child = spawnSync(validator, [], { input: source, encoding: 'utf8', timeout: 30000,
      maxBuffer: 1024 * 1024, windowsHide: true });
    if (child.error || child.status !== 0 || !child.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
      throw child.error ?? Error(`${record.id}: ${child.stderr || child.stdout}`);
    records.push({ id: record.id, sourceSha256: record.sha256, stdout: child.stdout, stderr: child.stderr, exitCode: child.status });
  }
  const receipt = { passed: true, shaderCompilation: false, gpuExecution: false, records,
    validatorSha256: createHash('sha256').update(await readFile(validator)).digest('hex') };
  await writeFile(join(output, 'naga.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return receipt;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportApertureVisibility(process.argv[2]).then(async result => {
    if (process.argv[3]) await validateApertureVisibility(process.argv[2], process.argv[3]);
    console.log(JSON.stringify(result));
  })
    .catch(error => { console.error(error); process.exitCode = 1; });
