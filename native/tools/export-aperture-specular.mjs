import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';
import { profiles } from './export-aperture-direct.mjs';
import { createLensStateSpecular } from '../../shaders/webgpu/aperture-lens-specular.mjs';

export async function exportApertureSpecular(output, validator) {
  if (!isAbsolute(output) || validator !== undefined && !isAbsolute(validator)) throw RangeError('Absolute NEW output and optional validator required');
  await mkdir(output); const h = await loadRayTransport('specular'), records = [];
  for (const { id, params } of profiles) {
    const graph = createLensStateSpecular({ h, graph: h.manifest.buildSpecularTransportWGSL(h.ray, params), params });
    await mkdir(join(output, id));
    for (const [name, code] of Object.entries(graph.files)) {
      const file = `${id}/${name}`; await writeFile(join(output, file), code, { flag: 'wx' }); let validation = null;
      if (validator) {
        const r = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 ** 2 });
        if (r.error || r.status !== 0 || !r.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
          throw r.error ?? Error(`${file}: ${r.stderr || r.stdout}`);
        validation = { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
      }
      records.push({ file, bytes: Buffer.byteLength(code), sha256: createHash('sha256').update(code).digest('hex'), validation });
    }
    await writeFile(join(output, id, 'graph.json'), JSON.stringify(graph.manifest, null, 2), { flag: 'wx' });
  }
  const result = { records, runtimeActivated: false, nagaValidated: !!validator, gpuExecuted: false,
    validatorSha256: validator ? createHash('sha256').update(await readFile(validator)).digest('hex') : null,
    scope: 'Optional five-stage optical Specular with unchanged384B/group2 continuation ABI; no native runtime or full optics acceptance.' };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(result, null, 2), { flag: 'wx' }); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportApertureSpecular(process.argv[2], process.argv[3]).then(r => console.log(JSON.stringify({ sources: r.records.length,
    nagaValidated: r.nagaValidated, runtimeActivated: false }))).catch(error => { console.error(error); process.exitCode = 1; });
