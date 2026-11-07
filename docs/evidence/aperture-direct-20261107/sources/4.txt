// Separate optional optical graph export. Does not alter the ordinary native catalog.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';

export const profiles = Object.freeze([
  { id: 'lab', params: { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: true, cloudTransport: false, primarySkyDeferred: false } },
  { id: 'world-dry', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false, cloudTransport: false, primarySkyDeferred: false } },
  { id: 'world-dry-relief', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false,
    cloudTransport: false, primarySkyDeferred: false, globalRelief: true, reliefSourceCapability: 'overview-v1' } },
]);

export async function exportApertureDirect(output, validator) {
  if (!isAbsolute(output) || validator !== undefined && !isAbsolute(validator)) throw RangeError('Require absolute NEW output and optional validator paths');
  await mkdir(output);
  const host = await loadRayTransport('direct'), records = [], validations = [];
  for (const profile of profiles) {
    const base = host.manifest.buildDirectTransportWGSL(host.ray, profile.params);
    const graph = host.window.EngineDirectTransportBuilder.createApertureDirectTransport(base);
    await mkdir(join(output, profile.id));
    for (const [name, code] of Object.entries(graph.files)) {
      const file = `${profile.id}/${name}`, sha256 = createHash('sha256').update(code).digest('hex');
      await writeFile(join(output, file), code, { flag: 'wx' });
      records.push({ profile: profile.id, params: profile.params, file, bytes: Buffer.byteLength(code), sha256 });
      if (validator) {
        const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true,
          timeout: 30000, maxBuffer: 1024 * 1024 });
        if (result.error || result.status !== 0 || !result.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
          throw result.error ?? Error(`${file}: ${result.stderr || result.stdout}`);
        validations.push({ file, sha256, exitCode: result.status, stdout: result.stdout, stderr: result.stderr });
      }
    }
    await writeFile(join(output, profile.id, 'graph.json'), JSON.stringify(graph.manifest, null, 2), { flag: 'wx' });
  }
  const manifest = { schemaVersion: 1, records, validations, runtimeActivated: false,
    nagaValidated: !!validator, shaderCompiled: false, gpuExecuted: false,
    validatorSha256: validator ? createHash('sha256').update(await readFile(validator)).digest('hex') : null,
    scope: 'Optional shared five-stage dry optical Direct export; not final HDR effects, native dispatch or complete DOF' };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportApertureDirect(process.argv[2], process.argv[3]).then(result => console.log(JSON.stringify({ sources: result.records.length,
    validations: result.validations.length, runtimeActivated: false }))).catch(error => { console.error(error); process.exitCode = 1; });
