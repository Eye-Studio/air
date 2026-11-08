import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from '../../shaders/webgpu/optical-temporal-resolve.mjs';

/** Standalone shared-source export, never part of the ordinary native catalog. */
export async function exportOpticalTemporal(output, validator) {
  if (!isAbsolute(output) || validator !== undefined && !isAbsolute(validator))
    throw RangeError('Absolute NEW output and optional validator required');
  await mkdir(output); await mkdir(join(output, 'lab'));
  const records = [];
  for (const [name, code] of Object.entries({ 'temporal.wgsl': createOpticalTemporalResolveWGSL(),
    'display.wgsl': createOpticalTemporalDisplayWGSL() })) {
    const file = `lab/${name}`;
    await writeFile(join(output, file), code, { flag: 'wx' });
    let validation = null;
    if (validator) {
      const r = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true,
        timeout: 30000, maxBuffer: 1024 ** 2 });
      if (r.error || r.status !== 0 || !r.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
        throw r.error ?? Error(`${file}: ${r.stderr || r.stdout}`);
      validation = { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
    }
    records.push({ file, bytes: Buffer.byteLength(code), sha256: createHash('sha256').update(code).digest('hex'), validation });
  }
  const result = { records, runtimeActivated: false, gpuExecuted: false, nagaValidated: !!validator,
    validatorSha256: validator ? createHash('sha256').update(await readFile(validator)).digest('hex') : null,
    scope: 'Optional shared optical temporal resolve/display source validation only; no guide producer, history owner, native GPU, visual or performance acceptance.' };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportOpticalTemporal(process.argv[2], process.argv[3]).then(r => console.log(JSON.stringify({ sources: r.records.length,
    nagaValidated: r.nagaValidated, runtimeActivated: false, gpuExecuted: false })))
    .catch(error => { console.error(error); process.exitCode = 1; });
