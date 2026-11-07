import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../../shaders/webgpu/aperture-lens-state.mjs';
import { createApertureTransportGraph } from '../../shaders/webgpu/aperture-transport-graph.mjs';

const [output, validator] = process.argv.slice(2);
if (!isAbsolute(output) || !isAbsolute(validator)) throw Error('Absolute NEW output and validator required');
await mkdir(output); await mkdir(join(output, 'lab'));
const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
const files = { primary: graph.primary, center: graph.centerPrimary };
for (const role of graph.roles) for (const [name, code] of Object.entries(role.graph.files)) files[`${role.id}-${name.replace('.wgsl', '')}`] = code;
files.base = createApertureTransportGraph({ h, params, features: { reflections: false, glossy: false } }).base;
const records = [];
for (const [name, code] of Object.entries(files)) {
  const file = `lab/${name}.wgsl`; await writeFile(join(output, file), code, { flag: 'wx' });
  const r = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 ** 2 });
  if (r.error || r.status !== 0 || !r.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed')) throw r.error ?? Error(`${file}: ${r.stderr || r.stdout}`);
  records.push({ file, bytes: Buffer.byteLength(code), sha256: createHash('sha256').update(code).digest('hex'), validation: { exitCode: r.status, stdout: r.stdout, stderr: r.stderr } });
}
const manifest = { records, nagaValidated: true, runtimeActivated: false, gpuExecuted: false,
  validatorSha256: createHash('sha256').update(await readFile(validator)).digest('hex'), scope: 'Shared dry Lab complete transport modules and no-reflection base; no native dispatch or final optical acceptance.' };
await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ sources: records.length, nagaValidated: true, runtimeActivated: false }));
