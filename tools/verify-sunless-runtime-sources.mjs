import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

export async function verifySunlessRuntimeSources(root, archivePath) {
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const source = { revision: git(['rev-parse', 'HEAD']), trackedDirty: git(['status', '--porcelain', '--untracked-files=no']) !== '' };
  const archive = await readFile(archivePath), files = unzipSync(archive);
  const index = JSON.parse(Buffer.from(files['index.json']));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(archive), '6d75d51e13b614ad4e16de565ca90c200946e2cb70ce8a3e1f9fdcb49cc9c934');
  const read = name => {
    const entry = index.entries['probe/' + name]; assert.ok(entry, name);
    const bytes = Buffer.from(files['blobs/' + entry.sha256]);
    assert.equal(bytes.length, entry.bytes); assert.equal(hash(bytes), entry.sha256); return bytes;
  };
  const { loadRayTransport } = await import(pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')).href);
  const h = await loadRayTransport('specular'), ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
  assert.equal(ray.atmosphereSourceDemandRevision, 'zero-source-v1');
  const params = { ...JSON.parse(read('params.json')), reliefSourceCapability: 'single-point-v3', pointSampleFusion: true };
  const selector = h.window.EngineWgslModuleSelector;
  const generated = { primary: selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(ray, 'trace', params), 'traceMain'),
    atmosphere: selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(ray, 'atmosphere', params), 'atmosphereMain') };
  for (const [role, build] of [['direct', 'buildDirectTransportWGSL'], ['specular', 'buildSpecularTransportWGSL']]) {
    const graph = h.manifest[build](ray, params);
    const stages = role === 'direct' ? h.manifest.DIRECT_TRANSPORT_STAGES : h.manifest.getSpecularTransportStages(params);
    for (const stage of stages) generated[stage.id] = graph.files[stage.file];
  }
  const matches = Object.entries(generated).map(([name, source]) => {
    const actual = Buffer.from(source), captured = read('single-point-v3-sunless-atmosphere-' + name + '.wgsl');
    assert.equal(actual.toString(), captured.toString(), name + ' must equal the actual qualified candidate source');
    return { name, bytes: actual.length, sha256: hash(actual) };
  });
  assert.equal(matches.length, 12);
  return { scope: 'Exact selected runtime source equality to previously executed GPU candidate; not a new GPU dispatch, ordinary image or Metal test',
    source, sourcePolicy: ray.atmosphereSourceDemandRevision, archiveSha256: hash(archive), matches };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [root, archive, destination] = process.argv.slice(2); assert.ok(root && archive && destination);
  const receipt = await verifySunlessRuntimeSources(resolve(root), resolve(archive));
  await writeFile(resolve(destination), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ matchedSources: receipt.matches.length, sourcePolicy: receipt.sourcePolicy }));
}
