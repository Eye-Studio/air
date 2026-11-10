import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

export async function verifyGlobalSupportRuntimeSources(root, archivePath) {
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const provenance = { revision: git(['rev-parse', 'HEAD']), trackedDirty: git(['status', '--porcelain', '--untracked-files=no']) !== '' };
  const archive = await readFile(archivePath), files = unzipSync(archive);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(archive), 'c1bdd2a510571f9163b5516dd18d260b077ef1c0642f718373617d7175a6fa8b');
  const index = JSON.parse(Buffer.from(files['index.json']));
  const read = name => {
    const entry = index.entries['probe/' + name]; assert.ok(entry, name);
    const bytes = Buffer.from(files['blobs/' + entry.sha256]);
    assert.equal(bytes.length, entry.bytes); assert.equal(hash(bytes), entry.sha256); return bytes;
  };
  const { loadRayTransport } = await import(pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')).href);
  const h = await loadRayTransport('specular'), ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
  assert.ok(h.window.EngineGlobalSupportStep);
  const params = { ...JSON.parse(read('params.json')), reliefSourceCapability: 'single-point-v3',
    pointSampleFusion: true, globalSupportStep: true };
  const select = h.window.EngineWgslModuleSelector.selectStageModuleSource;
  const generated = { primary: select(h.manifest.buildRayPassWGSL(ray, 'trace', params), 'traceMain'),
    atmosphere: select(h.manifest.buildRayPassWGSL(ray, 'atmosphere', params), 'atmosphereMain') };
  for (const role of ['direct', 'specular']) {
    const graph = h.manifest['build' + role[0].toUpperCase() + role.slice(1) + 'TransportWGSL'](ray, params);
    const stages = role === 'direct' ? h.manifest.DIRECT_TRANSPORT_STAGES : h.manifest.getSpecularTransportStages(params);
    for (const stage of stages) generated[stage.id] = graph.files[stage.file];
  }
  const matches = Object.entries(generated).map(([name, source]) => {
    const actual = Buffer.from(source), captured = read('single-point-v3-all-global-support-step-' + name + '.wgsl');
    assert.equal(actual.toString(), captured.toString(), name + ' differs from the executed GPU source');
    return { name, bytes: actual.length, sha256: hash(actual) };
  });
  assert.equal(matches.length, 12);
  return { provenance, matches, archiveSha256: hash(archive),
    scope: 'Exact selected assembled source equality to executed frozen GPU candidate; not new execution or Rocket FPS evidence' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [root, archive, output] = process.argv.slice(2); assert.ok(root && archive && output);
  const receipt = await verifyGlobalSupportRuntimeSources(resolve(root), resolve(archive));
  await writeFile(resolve(output), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ matches: receipt.matches.length, provenance: receipt.provenance }));
}
