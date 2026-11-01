import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { buildPlanetMeshMaskedRays, maskedPlaneReference, analyzePlanetMeshMaskedRays, maskedRayHash }
  from '../tools/planet-mesh-masked-rays.mjs';

const built = await buildPlanetMeshMaskedRays();
const html = readFileSync(new URL('./planet-mesh-masked-rays.html', import.meta.url), 'utf8');
const asFloat = descriptor => {
  const bytes = built.buffers.get(descriptor.file);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
};

function validReport() {
  return { schema: 1, status: 'GPU_COMPLETE', phase: 'disposed', errors: [], pipelineCount: 1,
    allocatedBuffers: 8, destroyedBuffers: 8, deviceDestroyed: true,
    fixtureSha256: maskedRayHash(JSON.stringify(built.fixture, null, 2)), shaderSha256: built.fixture.shaderSha256,
    cases: built.fixture.cases.map((spec, k) => ({ name: spec.name, count: spec.count,
      terrainSha256: spec.terrain.sha256, queriesSha256: spec.queries.sha256, omittedNonfinite: spec.count * 8,
      values: built.references[k].expected.flatMap((hit, i) => [...hit, 1234567, i, Number(hit[0] > 0)]),
      invalidHeaderValues: Array.from({ length: spec.count }, (_, i) => [-1, 0, 0, -1, -1, 1234567, i, 0]).flat(),
    })) };
}

test('ten authored rays have independent known distances and correct same/split BLAS ownership', () => {
  assert.equal(built.fixture.count, 10);
  assert.deepEqual(built.references.flatMap(r => r.expected.map(hit => hit[0])), [1, 2, -1, -1, 1, 2, 1, -1, -1, -1]);
  assert.deepEqual(built.references[0].expected[0].slice(3), [2, 0]);
  assert.deepEqual(built.references[0].expected[1].slice(3), [3, 0]);
  assert.deepEqual(built.references[1].expected[0].slice(3), [0, 1]);
  assert.deepEqual(built.fixture.cases.map(c => c.chunkCount), [1, 2]);
  const q = { worldOrigin: [0, 0, 0], direction: [0, 0, 1], maxDist: 3 };
  assert.deepEqual(maskedPlaneReference(q, [{ z: 1, tri: 7, chunk: 2 }]), [1, .25, .5, 7, 2]);
  assert.equal(maskedPlaneReference({ ...q, worldOrigin: [0, 0, 1] }, [{ z: 2, tri: 0, chunk: 0 }])[0], 1);
  assert.equal(maskedPlaneReference({ ...q, maxDist: 1 }, [{ z: 1, tri: 0, chunk: 0 }])[0], -1);
  assert.equal(maskedPlaneReference({ ...q, worldOrigin: [10000, -10, 0] }, [{ z: 1, tri: 0, chunk: 0 }])[0], -1);
});

test('original quarter metre survives input while camera-relative reconstruction does not', () => {
  const spec = built.fixture.cases[1], queries = asFloat(spec.queries), q = built.references[1].queries[0];
  assert.equal(q.camera.x, 2 ** 24); assert.equal(q.worldOrigin[0], .25);
  assert.equal(queries[0], -(2 ** 24)); assert.equal(queries[8], .25);
  assert.equal(Math.fround(queries[0] + q.camera.x), 0);
  assert.equal(maskedPlaneReference(q, built.references[1].planes)[0], 2);
  assert.equal(maskedPlaneReference({ ...q, worldOrigin: [0, 0, 0] }, built.references[1].planes)[0], 1);
  assert.match(built.shader, /q\.worldOrigin\.xyz,false/);
  assert.match(built.shader, /geometryBase, maskOrigin, shift, stopOnHit/);
  assert.doesNotMatch(built.shader, /ro \+ uCamPos/);
});

test('actual packed three-view aggregate keeps terrain prefix and single shared geometry suffix', () => {
  assert.equal(built.fixture.terrainFloats, 16); assert.equal(built.fixture.viewSlots, 3);
  for (const spec of built.fixture.cases) {
    const terrain = asFloat(spec.terrain), queries = asFloat(spec.queries);
    assert.equal(terrain[0], 17); assert.equal(terrain[15], -23);
    assert.equal(spec.viewOffsets.length, 3);
    for (const [slot, offset] of spec.viewOffsets.entries()) {
      assert.equal(offset % 64, 0); assert.equal(terrain[offset], 638217);
      assert.equal(terrain[offset + 2], slot + 1); assert.equal(terrain[offset + 4], spec.chunkCount);
      assert.equal(terrain[offset + 7], spec.geometryBase); assert.equal(terrain[offset + 9], slot);
      assert.equal(terrain[offset + 10], 16); assert.equal(terrain[offset + 11], terrain.length);
      assert.equal(spec.geometryBase + terrain[offset + 8], terrain.length);
    }
    for (let i = 0; i < spec.count; i++) assert.ok(spec.viewOffsets.includes(queries[i * 12 + 7]));
    for (const desc of [spec.terrain, spec.queries]) {
      assert.equal(built.buffers.get(desc.file).length, desc.bytes);
      assert.equal(maskedRayHash(built.buffers.get(desc.file)), desc.sha256);
    }
  }
  assert.equal((built.shader.match(/var<storage/g) ?? []).length, 3);
  assert.match(built.shader, /@binding\(16\) var<storage,read> terrainPatch/);
  assert.match(built.shader, /ro\.y>9\.0 \|\| \(p\.z<1\.5 && p\.x>0\.125\)/);
  assert.equal(maskedRayHash(built.shader), built.fixture.shaderSha256);
});

test('analytic report passes with hit/miss, any-hit, poison and invalid-header controls', () => {
  assert.equal(analyzePlanetMeshMaskedRays(validReport(), built).status, 'PASS');
});

test('analyzer rejects forged identity, schema, completion, errors and incomplete disposal', () => {
  for (const [key, value] of [['schema', 2], ['status', 'PASS'], ['phase', 'running'],
    ['errors', ['GPU error']], ['errors', null], ['fixtureSha256', 'forged'], ['shaderSha256', 'forged'],
    ['pipelineCount', 2], ['allocatedBuffers', 7], ['destroyedBuffers', 7], ['deviceDestroyed', false], ['cases', []]]) {
    const report = validReport(); report[key] = value;
    assert.equal(analyzePlanetMeshMaskedRays(report, built).status, 'FAIL', key);
  }
});

test('analyzer rejects omitted controls, forged input hashes, sparse/nonfinite and malformed sample shapes', () => {
  const mutations = [row => { row.name = 'forged'; }, row => { row.count--; }, row => { row.omittedNonfinite = 0; },
    row => { delete row.omittedNonfinite; }, row => { row.terrainSha256 = 'x'; }, row => { row.queriesSha256 = 'x'; },
    row => { row.values.pop(); }, row => { row.values[1] = NaN; }, row => { delete row.values[1]; },
    row => { delete row.invalidHeaderValues; }, row => { row.invalidHeaderValues[0] = 1; },
    row => { row.invalidHeaderValues[7] = 1; }, row => { row.invalidHeaderValues[5] = 0; }];
  for (const mutate of mutations) {
    const report = validReport(); mutate(report.cases[0]);
    assert.equal(analyzePlanetMeshMaskedRays(report, built).status, 'FAIL', mutate.toString());
  }
});

test('analyzer rejects changed markers, any-hit, false misses/hits, masked near hit and wrong attributes', () => {
  for (const [group, word, value] of [[0, 0, -1], [0, 0, .005], [0, 1, 2], [0, 2, -.01],
    [0, 3, 0], [0, 4, 1], [0, 5, 0], [0, 6, 1], [0, 7, 0], [0, 16, 1], [0, 23, 1],
    [1, 0, 1], [1, 3, 2], [1, 4, 0], [1, 31, 1]]) {
    const report = validReport(); report.cases[group].values[word] = value;
    assert.equal(analyzePlanetMeshMaskedRays(report, built).status, 'FAIL', `${group}/${word}/${value}`);
  }
});

// No real WebGPU: exercise only pre-allocation provenance and failure cleanup.
async function failedHost({ corrupt = false, scopeFailure = false } = {}) {
  const json = JSON.stringify(built.fixture, null, 2), expected = maskedRayHash(json);
  let click, requested = 0, destroyed = 0, compiled = 0;
  const button = { disabled: false, addEventListener: (_, fn) => { click = fn; } }, output = { textContent: '' };
  const shaderBytes = Buffer.from(built.shader), raw = Buffer.from(corrupt ? json + ' ' : json);
  const device = { lost: new Promise(() => {}), addEventListener() {}, pushErrorScope() {},
    createShaderModule: () => { compiled++; throw Error('mock compile failure'); },
    queue: { onSubmittedWorkDone: async () => {} },
    popErrorScope: async () => { if (scopeFailure) throw Error('mock scope failure'); return null; },
    destroy: () => { destroyed++; } };
  const script = html.replace('__FIXTURE_SHA256__', expected).match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, { document: { querySelector: key => key === '#run' ? button : output },
    location: { hostname: 'localhost' }, crypto: webcrypto, TextDecoder, Uint8Array,
    fetch: async path => ({ ok: true, arrayBuffer: async () => {
      const b = path === './fixture.json' ? raw : shaderBytes;
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    } }), navigator: { gpu: { requestAdapter: async () => ({ requestDevice: async () => { requested++; return device; } }) } },
  });
  await click(); await click();
  return { report: JSON.parse(output.textContent), requested, compiled, destroyed };
}

test('HTML fixture hash rejects before device creation; one-shot compiler failure always disposes device', async () => {
  const corrupt = await failedHost({ corrupt: true });
  assert.equal(corrupt.requested, 0); assert.equal(corrupt.report.status, 'ERROR');
  assert.match(corrupt.report.failure, /Fixture provenance/);
  const failed = await failedHost({ scopeFailure: true });
  assert.equal(failed.requested, 1); assert.equal(failed.compiled, 1); assert.equal(failed.destroyed, 1);
  assert.equal(failed.report.status, 'ERROR'); assert.equal(failed.report.phase, 'disposed');
  assert.equal(failed.report.deviceDestroyed, true); assert.match(failed.report.errors[0], /mock scope failure/);
  assert.match(html, /new Float32Array\(spec.count\*8\)\.fill\(NaN\)/);
  assert.match(html, /invalid\[i\*12\+7\]=0/);
  assert.match(html, /const invalidHeaderValues=await capture\(false\)/);
  assert.match(html, /const omitted=await capture\(true\)/);
});
