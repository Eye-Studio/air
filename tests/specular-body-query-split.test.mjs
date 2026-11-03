import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { splitSpecularBodyQuery } from '../shaders/webgpu/specular-body-query-split.mjs';

// Keep the actual manifest/ray and window selector available to compiler fixtures.
export async function loadSpecularGraph() {
  const loaded = await loadRayTransport('specular');
  return { ...loaded, selector: loaded.window.EngineWgslModuleSelector };
}
const { manifest, ray, builder, selector } = await loadSpecularGraph();
const api = { functionRange: builder.functionRange, selectStageModuleSource: selector.selectStageModuleSource };
const plain = value => JSON.parse(JSON.stringify(value));
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false };
const build = extra => manifest.buildSpecularTransportWGSL(ray, { ...base, ...extra });
const profiles = {
  full: {}, singleV3: { reliefSourceCapability: 'single-point-v3' },
  directional: { reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
    solarParentDirectionalBounds: true, pointSampleFusion: true },
};
const inputs = Object.entries(profiles).map(([name, options]) => [name, build(options)]);
const fn = (source, name) => builder.functionRange(source, name).text;
const expandFile = 'specular-expand.wgsl', bodyFile = 'specular-body-query.wgsl';
const expectedFiles = ['specular-prepare.wgsl', bodyFile, expandFile, 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const opaqueName = 'specularTraceOpaqueSceneResultWithBody', sceneName = 'specularTraceSceneResultWithBody';
const traceLine = '  let h2 = traceScene(base.reflOrigin, base.reflDir);';
const seededLines = `  let temp = specularStageRecords[recordIndex].leaf;
  let body = GravityBodyHit(temp.rd.x, temp.rd.y, temp.ro);
  let h2 = ${sceneName}(base.reflOrigin, base.reflDir, 0.0, body).hit;`;
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

for (const [profile, input] of inputs) {
  const result = splitSpecularBodyQuery(input, api);
  test(`${profile}: pure bounded six-stage manifest preserves all memory/resource contracts`, () => {
    const frozen = freeze(plain(input)), before = JSON.stringify(frozen);
    let calls = 0;
    const next = splitSpecularBodyQuery(frozen, { ...api, selectStageModuleSource: (...args) => {
      calls++; return api.selectStageModuleSource(...args);
    } });
    assert.equal(calls, 2);
    assert.equal(JSON.stringify(frozen), before);
    assert.deepEqual(Object.keys(next.files), expectedFiles);
    assert.deepEqual(next.manifest.stages, expectedFiles);
    assert.deepEqual(next.manifest.stageOrder, ['prepare', 'bodyQuery', 'expand', 'lighting', 'solarLighting', 'compose']);
    assert.equal(next.manifest.binding.bodyQuery, 'read_write');
    assert.equal(next.manifest.dispatchWorkgroupsZ.bodyQuery, 1);
    for (const key of ['layouts', 'bytesPerPixel', 'recordType', 'tileABI', 'memoryExamples',
      'workgroupSize', 'primaryWater', 'retainedResourceGroups', 'limitations']) {
      assert.deepEqual(plain(next.manifest[key]), plain(input.manifest[key]), key);
    }
    assert.deepEqual(Object.fromEntries(Object.entries(next.manifest.binding).filter(([k]) => k !== 'bodyQuery')),
      plain(input.manifest.binding));
    assert.match(next.manifest.transientAlias.contract, /No live leaf.ro\/rd consumers precede Expand/);
    assert.match(next.manifest.transientAlias.contract, /overwrites the entire leaf/);
  });

  test(`${profile}: exact producer call, eligibility, tile mapping and two transient stores`, () => {
    const original = fn(input.files[expandFile], 'specularMain');
    const body = fn(result.files[bodyFile], 'specularMain');
    assert.equal(body.slice(0, body.indexOf('  let body =')), original.slice(0, original.indexOf(traceLine)));
    assert.match(body, /let body = intersectGravityBodyHit\(base.reflOrigin, base.reflDir\);/);
    assert.deepEqual(body.match(/specularStageRecords\[recordIndex\][^;]* = [^;]*;/g), [
      'specularStageRecords[recordIndex].leaf.ro = body.normal;',
      'specularStageRecords[recordIndex].leaf.rd = vec3f(body.t, body.isTerrain, 0.0);',
    ]);
    for (const helper of ['glassTilePixel', 'glassTileRecordIndex', 'intersectGravityBodyHit',
      'gravityBodySphereRootMasked', 'intersectTerrainPatch']) {
      assert.equal(fn(result.files[bodyFile], helper), fn(input.files[expandFile], helper), helper);
    }
    assert.doesNotMatch(result.files[bodyFile], /fn traceOpaqueSceneResult\(|fn traceSceneResult\(/);
    assert.match(body, /isSpecular < 0.5 \|\| specularStageRecords\[recordIndex\].base.applyReflection < 0.5/);
    assert.ok(body.indexOf('arrayLength') < body.indexOf('let base ='));
    assert.ok(body.indexOf('applyReflection < 0.5') < body.indexOf('let body ='));
    const prepare = fn(result.files['specular-prepare.wgsl'], 'specularMain');
    assert.doesNotMatch(prepare, /\.leaf\b/);
    const stores = prepare.match(/specularStageRecords\[recordIndex\]\.\w+(?= =)/g);
    assert.deepEqual(stores.map(s => s.split('.').at(-1)), ['isSpecular', 'usePassThrough', 'atmosphereDist', 'pad', 'base']);
  });

  test(`${profile}: scene clones restore exactly and fresh original leaf overwrites the alias`, () => {
    const source = result.files[expandFile], original = input.files[expandFile];
    assert.equal(fn(source, 'specularMain').replace(seededLines, traceLine), fn(original, 'specularMain'));
    const restoredOpaque = fn(source, opaqueName).replace(`fn ${opaqueName}(`, 'fn traceOpaqueSceneResult(')
      .replace('skipRing: f32, bodyHit: GravityBodyHit)', 'skipRing: f32)')
      .replace('\n\n  let tBody = bodyHit.t;', '\n  let bodyHit = intersectGravityBodyHit(ro, rd);\n  let tBody = bodyHit.t;');
    assert.equal(restoredOpaque, fn(original, 'traceOpaqueSceneResult'));
    const restoredScene = fn(source, sceneName).replace(`fn ${sceneName}(`, 'fn traceSceneResult(')
      .replace('skipRing: f32, bodyHit: GravityBodyHit)', 'skipRing: f32)')
      .replace(`${opaqueName}(ro, rd, skipRing, bodyHit)`, 'traceOpaqueSceneResult(ro, rd, skipRing)');
    assert.equal(restoredScene, fn(original, 'traceSceneResult'));
    const main = fn(source, 'specularMain');
    assert.match(main, /GravityBodyHit\(temp.rd.x, temp.rd.y, temp.ro\)/);
    assert.ok(main.indexOf('let body =') < main.indexOf('var leaf: SpecularContinuationLeaf;'));
    assert.match(main, /leaf.ro = base.reflOrigin;\s+leaf.rd = base.reflDir;/);
    assert.match(main, /specularStageRecords\[recordIndex\].leaf = leaf;\s*}$/);
    assert.doesNotMatch(source, /fn intersectGravityBodyHit\(/);
    for (const file of Object.keys(input.files).filter(name => name !== expandFile)) {
      assert.equal(result.files[file], input.files[file], file);
    }
    for (const file of [bodyFile, expandFile]) {
      const code = result.files[file];
      assert.equal(selector.selectStageModuleSource(code, 'specularMain'), code, 'already source-pruned');
      for (const [, name] of code.matchAll(/\bfn (\w+)\(/g)) {
        if (['specularMain', opaqueName, sceneName].includes(name)) continue;
        assert.equal(fn(code, name), fn(original, name), name);
      }
      for (const [, type] of code.matchAll(/\bstruct (\w+)\s*\{/g)) {
        const pattern = new RegExp('struct ' + type + '\\s*\\{[^}]*\\}');
        assert.equal(code.match(pattern)[0], original.match(pattern)[0], type);
      }
    }
  });

  test(`${profile}: actual six modules remain at the existing eight-storage-buffer limit`, () => {
    const originalBindings = input.files[expandFile].match(/@group\(\d+\)\s*@binding\(\d+\)[^;]+;/g);
    for (const [file, code] of Object.entries(result.files)) {
      const bindings = code.match(/@group\(\d+\)\s*@binding\(\d+\)[^;]+;/g);
      const storage = bindings.filter(s => /var<storage,/.test(s));
      assert.equal(storage.length, 8, file);
      assert.equal(bindings.filter(s => /@group\(2\)/.test(s)).length, 2, file);
      if ([bodyFile, expandFile].includes(file)) assert.deepEqual(bindings, originalBindings);
      // The retained G-buffer dimension reference is bound, not a dangling helper reference.
      for (const name of new Set(code.match(/\bgbuf\w+/g))) {
        assert.match(code, new RegExp('var ' + name + '\\s*:'), `${file}: ${name}`);
      }
    }
  });
}

test('unsupported wet/full-record, untiled, duplicate and already split graphs fail closed', () => {
  const graph = inputs[0][1];
  for (const bad of [null, {}, build({ primaryWater: true }),
    { ...graph, manifest: { ...graph.manifest, bytesPerPixel: 1024 } },
    { ...graph, manifest: { ...graph.manifest, tileABI: null } },
    { ...graph, files: { ...graph.files, [bodyFile]: graph.files[expandFile] } },
    splitSpecularBodyQuery(graph, api)]) {
    assert.throws(() => splitSpecularBodyQuery(bad, api), /Expected canonical/);
  }
  assert.throws(() => splitSpecularBodyQuery(graph), /Expected canonical/);
  const layoutDrift = plain(graph);
  layoutDrift.manifest.layouts.SpecularContinuationLeaf.members[1].offset = 32;
  assert.throws(() => splitSpecularBodyQuery(layoutDrift, api), /layout policy changed/);
  for (const mutate of [
    g => { g.files[expandFile] += '\nfn specularTraceSceneResultWithBody() {}'; },
    g => { g.files[expandFile] += '\n' + fn(g.files[expandFile], 'traceSceneResult'); },
    g => { g.files[expandFile] = g.files[expandFile].replace('let tBody = bodyHit.t;', 'let tBody = bodyHit.t + 1.0;'); },
    g => { g.files[expandFile] = g.files[expandFile].replace(traceLine, traceLine.replace('base.reflDir', '-base.reflDir')); },
    g => { g.files['specular-prepare.wgsl'] = g.files['specular-prepare.wgsl'].replace(
      'specularStageRecords[recordIndex].base = continuation.base;', 'specularStageRecords[recordIndex].leaf.ro = vec3f(0.0);'); },
    g => { g.files[expandFile] = g.files[expandFile].replace('@binding(0) var<storage, read_write> specularStageRecords',
      '@binding(2) var<storage, read_write> specularStageRecords'); },
    g => { g.manifest.stageOrder.reverse(); },
  ]) {
    const changed = plain(graph); mutate(changed);
    assert.throws(() => splitSpecularBodyQuery(changed, api), /policy changed|collision|duplicate|Expected canonical/);
  }
  assert.throws(() => splitSpecularBodyQuery(graph, { ...api, functionRange: (s, n) => ({
    ...api.functionRange(s, n), start: 0,
  }) }), /stale function range/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('optional Naga validates all actual six-module full/single-v3/directional graphs; no GPU', {
  skip: !validator || !existsSync(validator),
}, () => {
  let count = 0;
  for (const [profile, graph] of inputs) {
    for (const [file, input] of Object.entries(splitSpecularBodyQuery(graph, api).files)) {
      const checked = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(checked.error);
      assert.equal(checked.status, 0, `${profile}/${file}: ${checked.stdout}${checked.stderr}`);
      count++;
    }
  }
  assert.equal(count, 18);
});
