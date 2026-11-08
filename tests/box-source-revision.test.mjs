import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { BOX_SOURCE_REVISION, restoreEntryNormalV0Scene, assertBoxSourceRevision } from './helpers/box-source-revision.mjs';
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
