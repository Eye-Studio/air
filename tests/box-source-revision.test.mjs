import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { BOX_SOURCE_REVISION, restoreEntryNormalV0Scene, assertBoxSourceRevision,
  restoreDefaultOrbitalSceneWrapper, restoreDefaultOrbitalManifestWiring } from './helpers/box-source-revision.mjs';
import { loadRayTransport, loadEntryNormalV0Transport } from './helpers/ray-transport.mjs';

const archive = await createOpticalEvidenceReader(new URL('../docs/evidence/ray-box-exit-normal-20261108/', import.meta.url));
const oldScene = (await archive.readArtifact('historical-ray-scene.js.txt')).toString().replaceAll('\r\n', '\n');
const newScene = (await archive.readArtifact('source-shaders__webgpu__ray-scene.js.txt')).toString().replaceAll('\r\n', '\n');

test('authenticated scene revision restores only the reviewed body, including Windows EOL input', async () => {
  assert.equal(restoreEntryNormalV0Scene(newScene), oldScene);
  assert.equal(restoreEntryNormalV0Scene(newScene.replaceAll('\n', '\r\n')), oldScene);
  const current = await readFile(new URL('../shaders/webgpu/ray-scene.js', import.meta.url), 'utf8');
  assert.equal(restoreEntryNormalV0Scene(current), oldScene);
  assertBoxSourceRevision(oldScene, current);
  assert.ok(Object.isFrozen(BOX_SOURCE_REVISION));
});

test('only the whole pinned orbital option wrapper reverses, and its default WGSL remains archive-exact', async () => {
  const source = (await readFile(new URL('../shaders/webgpu/ray-scene.js', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(source).digest('hex'), BOX_SOURCE_REVISION.orbitalWrapperNormalizedSha256);
  assert.equal(restoreEntryNormalV0Scene(source), oldScene);
  assert.equal(restoreDefaultOrbitalSceneWrapper(source),newScene);
  assert.equal(restoreDefaultOrbitalSceneWrapper(newScene),newScene);
  assert.equal(restoreEntryNormalV0Scene(source.replaceAll('\n','\r\n')), oldScene);
  const factory = text => { const scope = {window:{}}; vm.runInNewContext(text,scope);return scope.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL; };
  const current = factory(source), archived = factory(newScene);
  assert.equal(current(),archived());assert.equal(current({orbitalGeometry:true}),archived());
  // A real absence variant is deliberately NOT legitimized by this historical
  // loader: only the current wrapper's unchanged default can be replayed.
  assert.throws(()=>assertBoxSourceRevision(factory(oldScene)(),current({orbitalGeometry:false})));
  for (const mutated of [
    source+'\n// unreviewed wrapper addition\n',
    source.replace('options.orbitalGeometry !== false','options.orbitalGeometry === true'),
    source.replace("key !== 'orbitalGeometry'","key !== 'unreviewed'"),
    source.replace('source.slice(0, start) + source.slice(end)','source.slice(0, start)'),
    source.replace('hit.roughness = b.colorRoughness.w;','hit.roughness = 1.0;'),
    source.replace('if (t2 < tMax)','if (t2 <= tMax)'),
    source.replace('uGravityBodyRadius() > 0.5','uGravityBodyRadius() > 1.5'),
    source.replace('createRaySceneWGSL(options = {})','createRaySceneWGSL(options = {orbitalGeometry:false})'),
  ]) {
    assert.notEqual(mutated,source,'Mutation must be effective');
    assert.throws(()=>restoreEntryNormalV0Scene(mutated));
    assert.throws(()=>restoreDefaultOrbitalSceneWrapper(mutated));
    assert.throws(()=>assertBoxSourceRevision(oldScene,mutated));
  }
});

test('manifest snapshot reversal is whole-file pinned and rejects unrelated or absence-policy drift',async()=>{
  const source=await readFile(new URL('../shaders/webgpu/ray-pass-manifest.js',import.meta.url),'utf8');
  const restored=restoreDefaultOrbitalManifestWiring(source);
  assert.equal(createHash('sha256').update(restored).digest('hex'),'822c4f456c9817a900838f4640f1c2c8f3aba8f04e076d5cd02664de72004e27');
  assert.equal(restoreDefaultOrbitalManifestWiring(restored),restored);
  assert.equal(restoreDefaultOrbitalManifestWiring(source.replaceAll('\r\n','\n').replaceAll('\n','\r\n')),restored);
  for(const mutated of [source+'\n// new wiring',source.replace('params?.orbitalGeometry !== false','params?.orbitalGeometry === true'),
    source.replace("label: 'Trace'","label: 'Unreviewed trace'")]){
    assert.notEqual(mutated,source);assert.throws(()=>restoreDefaultOrbitalManifestWiring(mutated));
  }
});

test('inside/outside-function mutations, missing/duplicate functions and already-old input fail closed', () => {
  for (const mutated of [newScene.replace('if (t2 < tMax)', 'if (t2 <= tMax)'),
    newScene.replace('hit.roughness = b.colorRoughness.w;', 'hit.roughness = 1.0;'),
    newScene + '\n// unreviewed outside change\n', newScene.replace('fn intersectBox(', 'fn otherBox('),
    newScene + '\nfn intersectBox() {}', newScene.replace('  return hit;\n}', '  return hit;\n')])
    assert.throws(() => restoreEntryNormalV0Scene(mutated));
  assert.throws(() => restoreEntryNormalV0Scene(oldScene));
  assert.throws(() => restoreEntryNormalV0Scene(null));
  assert.throws(() => assertBoxSourceRevision(oldScene + '\n// unrelated', newScene));
  assert.throws(() => assertBoxSourceRevision(oldScene.replace('tMin > 0.001', 'tMin > 0.002'), newScene));
  assert.throws(() => assertBoxSourceRevision(newScene, newScene));
  assert.throws(() => assertBoxSourceRevision(oldScene, oldScene));
});

test('explicit historical contexts are isolated; default/current factories stay fixed and metadata is truthful', async () => {
  for (const kind of ['glass', 'direct', 'specular', 'glossy']) {
    const current = await loadRayTransport(kind), explicit = await loadRayTransport(kind, { boxRevision: 'exit-v1' });
    const previous = await loadEntryNormalV0Transport(kind);
    assert.equal(current.source, explicit.source);
    assert.equal(current.sourceRevision.boxRevision, 'exit-v1'); assert.equal(current.sourceRevision.historical, false);
    assert.equal(previous.sourceRevision.boxRevision, 'entry-v0'); assert.equal(previous.sourceRevision.historical, true);
    assert.match(previous.sourceRevision.scope, /not GPU\/native requalification/);
    assert.ok(Object.isFrozen(previous.sourceRevision));
    assertBoxSourceRevision(previous.source, current.source);
    assertBoxSourceRevision(previous.ray.createRaySceneWGSL(), current.ray.createRaySceneWGSL());
    assert.notEqual(previous.window, current.window); assert.notEqual(previous.ray, current.ray);
    assert.equal(current.source, (await loadRayTransport(kind)).source);
    assert.equal(JSON.stringify(current.result.manifest), JSON.stringify(previous.result.manifest));
  }
});

test('malformed revision selection never silently loads historical code', async () => {
  for (const options of [null, [], false, 'entry-v0', { boxRevision: 'entry' }, { boxRevision: null },
    { boxRevision: 0 }, { boxRevision: 'entry-v0', unrelated: true }])
    await assert.rejects(loadRayTransport('glass', options));
  await assert.rejects(loadEntryNormalV0Transport('unsupported'));
});
