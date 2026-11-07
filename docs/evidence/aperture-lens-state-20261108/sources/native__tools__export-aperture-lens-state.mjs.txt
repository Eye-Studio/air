import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';
import { profiles } from './export-aperture-direct.mjs';
import { createPixelApertureDirect, createPixelApertureVisibility } from '../../shaders/webgpu/aperture-pixel-transport.mjs';
import { withApertureLensState } from '../../shaders/webgpu/aperture-lens-state.mjs';
import { createLensStateEffect } from '../../shaders/webgpu/aperture-lens-effects.mjs';

export async function exportApertureLensState(output, validator) {
  if (!isAbsolute(output) || validator !== undefined && !isAbsolute(validator)) throw RangeError('Absolute NEW output and optional validator required');
  await mkdir(output); const h = withApertureLensState(await loadRayTransport('glass')), records = [];
  for (const { id, params } of profiles) {
    const graph = createPixelApertureDirect({ h, graph: h.manifest.buildDirectTransportWGSL(h.ray, params) });
    const files = { 'visibility.wgsl': createPixelApertureVisibility({ h, params }), ...graph.files };
    for (const pass of ['indirect', 'specular']) files[pass + '.wgsl'] = createLensStateEffect({ h, params,
      source: h.manifest.buildRayPassWGSL(h.ray, pass, params), entryPoint: pass + 'Main' });
    await mkdir(join(output, id));
    for (const [name, code] of Object.entries(files)) {
      const file = `${id}/${name}`; await writeFile(join(output, file), code, { flag: 'wx' }); let validation = null;
      if (validator) {
        const r = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 ** 2 });
        if (r.error || r.status !== 0 || !r.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
          throw r.error ?? Error(`${file}: ${r.stderr || r.stdout}`);
        validation = { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
      }
      records.push({ file, bytes: Buffer.byteLength(code), sha256: createHash('sha256').update(code).digest('hex'), validation });
    }
  }
  const result = { records, stateABI: h.opticalLensStateABI, runtimeActivated: false, nagaValidated: !!validator, gpuExecuted: false,
    validatorSha256: validator ? createHash('sha256').update(await readFile(validator)).digest('hex') : null,
    scope: 'Optional shared lens-state visibility/Direct5/rawIndirect/rawSpecular profiles; no native owner or complete optics acceptance.' };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(result, null, 2), { flag: 'wx' }); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportApertureLensState(process.argv[2], process.argv[3]).then(r => console.log(JSON.stringify({ sources: r.records.length,
    nagaValidated: r.nagaValidated, runtimeActivated: false }))).catch(error => { console.error(error); process.exitCode = 1; });
