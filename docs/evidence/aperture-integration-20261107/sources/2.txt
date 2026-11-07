// Scene-independent optional optical integration. Not a native startup request.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';

export async function exportApertureIntegration(output, validator) {
  if (!isAbsolute(output) || validator !== undefined && !isAbsolute(validator)) throw RangeError('Require absolute NEW output and optional validator paths');
  await mkdir(output);
  const { ray } = await loadRayTransport('glass'), records = [];
  for (const [file, factory, entryPoint] of [
    ['accumulate.wgsl', 'createRayApertureAccumulateWGSL', 'apertureAccumulateMain'],
    ['resolve.wgsl', 'createRayApertureResolveWGSL', 'apertureResolveMain'],
  ]) {
    const code = ray[factory](), sha256 = createHash('sha256').update(code).digest('hex');
    await writeFile(join(output, file), code, { flag: 'wx' });
    let validation = null;
    if (validator) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true,
        timeout: 30000, maxBuffer: 1024 * 1024 });
      if (result.error || result.status !== 0 || !result.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
        throw result.error ?? Error(`${file}: ${result.stderr || result.stdout}`);
      validation = { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    }
    records.push({ file, factory, entryPoint, sha256, bytes: Buffer.byteLength(code), validation });
  }
  const result = { schemaVersion: 1, records, frameBytes: 48, workgroupSize: [8, 8, 1],
    group: 0, meanFormat: 'rgba32float', outputFormat: 'rgba16float', maxSamples: 4096,
    countIsPrivateNotOriginalAlpha: true, frameLocalNotTemporal: true,
    activeMeanOrigin: [0, 0], demand: 'cropped to the integration rectangle; upper-left active tiles of a capacity texture',
    runtimeActivated: false, nagaValidated: !!validator, gpuExecuted: false,
    validatorSha256: validator ? createHash('sha256').update(await readFile(validator)).digest('hex') : null };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportApertureIntegration(process.argv[2], process.argv[3]).then(result => console.log(JSON.stringify({ sources: result.records.length,
    nagaValidated: result.nagaValidated, runtimeActivated: false }))).catch(error => { console.error(error); process.exitCode = 1; });
