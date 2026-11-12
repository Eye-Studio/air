import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildHeadlampQueryLoopSource } from '../shaders/webgpu/headlamp-query-loop-source.mjs';

const [rootArg, outputArg, validatorArg] = process.argv.slice(2);
assert.ok(rootArg && outputArg && validatorArg,
  'Usage: node tools/headlamp-query-loop-naga.mjs <checkout> <new output> <Naga executable>');
const root = resolve(rootArg), output = resolve(outputArg), validator = resolve(validatorArg);
const sha = source => createHash('sha256').update(source).digest('hex');
await mkdir(output);
const save = (name, value) => writeFile(join(output, name),
  typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
await save('transform.mjs', await readFile(new URL('../shaders/webgpu/headlamp-query-loop-source.mjs', import.meta.url), 'utf8'));
const { loadRayTransport } = await import(pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')));
const records = [];
for (const kind of ['direct', 'specular']) {
  const h = await loadRayTransport(kind);
  for (const wet of [false, true]) {
    const params = { maxSpheres: 32, worldGeometry: true, orbitalGeometry: false,
      primaryWater: wet, lineLighting: true, globalRelief: true, cloudTransport: false,
      proPrimarySkyMiss: true, reliefDirectionalBounds: !wet, solarParentDirectionalBounds: !wet,
      reliefSourceCapability: wet ? 'full' : 'point-pair-v3-v4', cooperativeAtmosphere: false };
    const graph = h.manifest[kind === 'direct' ? 'buildDirectTransportWGSL' : 'buildSpecularTransportWGSL'](
      h.manifest.createRuntimeRaySourceProvider(h.ray), params);
    const original = graph.files[kind + '-lighting.wgsl'];
    const code = buildHeadlampQueryLoopSource(original, h.window.EngineWgslModuleSelector.functionRange);
    const name = `${kind}-${wet ? 'wet' : 'dry'}`;
    await save(name + '-original.wgsl', original);
    await save(name + '-candidate.wgsl', code);
    const result = spawnSync(validator, [], { input: code, encoding: 'utf8', timeout: 30000, windowsHide: true });
    await save(name + '.json', { status: result.status, signal: result.signal,
      error: result.error ? String(result.error) : null, stdout: result.stdout, stderr: result.stderr });
    records.push({ name, params, originalSha256: sha(original), candidateSha256: sha(code),
      bytes: Buffer.byteLength(code), passed: result.status === 0 && !result.error });
    assert.equal(records.at(-1).passed, true, name + ' Naga validation failed');
  }
}
await save('report.json', { passed: true, records,
  scope: 'OFF candidate source and Naga only; not GPU execution, compile speed, FPS or platform acceptance' });
console.log(JSON.stringify({ passed: true, modules: records.length }));
