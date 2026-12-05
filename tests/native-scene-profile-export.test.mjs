import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const realGenerated = join(root, 'native/shaders/generated');

const EXPECTED_PROFILES = Object.freeze([
  Object.freeze({
    id: 'lab',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: false,
      primaryWater: false,
      lineLighting: true,
    }),
    directBytes: 16,
    specularBytes: 384,
  }),
  Object.freeze({
    id: 'world-dry',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: false,
    }),
    directBytes: 16,
    specularBytes: 384,
  }),
  Object.freeze({
    id: 'world-dry-lit',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: true,
      orbitalGeometry: false,
    }),
    directBytes: 16,
    specularBytes: 384,
  }),
  Object.freeze({
    id: 'world-dry-relief',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: false,
      globalRelief: true,
      reliefSourceCapability: 'overview-v1',
    }),
    directBytes: 16,
    specularBytes: 384,
  }),
  Object.freeze({
    id: 'world-dry-regional-relief',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: false,
      globalRelief: true,
      reliefSourceCapability: 'regional-v1',
    }),
    directBytes: 16,
    specularBytes: 384,
  }),
  Object.freeze({
    id: 'world-water',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: true,
      lineLighting: false,
    }),
    directBytes: 816,
    specularBytes: 1024,
  }),
  Object.freeze({
    id: 'forest',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      orbitalGeometry: false,
      primaryWater: false,
      lineLighting: false,
    }),
    directBytes: 16,
    specularBytes: 384,
  }),
]);

const GRAPH_IDS = Object.freeze(['direct', 'glass', 'specular', 'glossy']);
const ATOMIC_PASS_IDS = Object.freeze([
  'resolve', 'indirect', 'atmosphere', 'output', 'outputDof',
]);

const DEFAULT_STAGED_PARAMS = Object.freeze({
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: true,
  lineLighting: true,
});

const BUILDERS = Object.freeze({
  direct: 'buildDirectTransportWGSL',
  glass: 'buildGlassTransportWGSL',
  specular: 'buildSpecularTransportWGSL',
  glossy: 'buildGlossyTransportWGSL',
});

const STAGE_LISTS = Object.freeze({
  direct: 'DIRECT_TRANSPORT_STAGES',
  glass: 'GLASS_TRANSPORT_STAGES',
  specular: 'SPECULAR_TRANSPORT_STAGES',
  glossy: 'GLOSSY_TRANSPORT_STAGES',
});

function snapshotGenerated() {
  if (!existsSync(realGenerated)) return null;
  const snapshot = {};
  function visit(directory, prefix = '') {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name), key = prefix + name, st = statSync(path);
      snapshot[key] = st.isDirectory() ? { dir: true, mtimeMs: st.mtimeMs }
        : { size: st.size, mtimeMs: st.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex') };
      if (st.isDirectory()) visit(path, key + '/');
    }
  }
  visit(realGenerated);
  return snapshot;
}

function assembleToTemp() {
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-profiles-'));
  const before = snapshotGenerated();
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
  });
  const after = snapshotGenerated();
  return { outDir, before, after, result };
}

function listFilesRecursive(directory, prefix = '') {
  const names = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    const key = prefix + name;
    if (statSync(path).isDirectory()) names.push(...listFilesRecursive(path, key + '/'));
    else names.push(key);
  }
  return names;
}

function stageFileNames(manifest, graphId) {
  // Host Array: VM-realm arrays from loadRayTransport break assert.deepEqual.
  return Array.from(manifest[STAGE_LISTS[graphId]], (stage) => String(stage.file));
}

function hostJson(value) {
  return JSON.parse(JSON.stringify(value));
}

test('ordinary Planet overview fallback routes through the single world-dry-relief bank', () => {
  const src = readFileSync(join(root, 'native/src/gfx/shader_profile.rs'), 'utf8');
  assert.match(src, /admits_planet_overview_local_dem/);
  assert.equal(
    EXPECTED_PROFILES.filter((profile) => profile.id === 'world-dry-relief').length,
    1,
    'No duplicate Planet-specific relief profile export',
  );
  const relief = EXPECTED_PROFILES.find((profile) => profile.id === 'world-dry-relief');
  assert.equal(relief.params.reliefSourceCapability, 'overview-v1');
  assert.equal(relief.params.globalRelief, true);
});

test('native scene profiles export exact full Pro graphs, atomics, sources and shared WGSL', async () => {
  const { outDir, before, after, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    assert.deepEqual(after, before, 'real native/shaders/generated must stay untouched');
    const context={window:{EngineShaderChunks:{}}};
    vm.runInNewContext(readFileSync(join(root,'shaders/webgpu/post.js'),'utf8'),context);
    assert.equal(readFileSync(join(outDir,'post-tiles.wgsl'),'utf8'),context.window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL());

    const catalog = JSON.parse(readFileSync(join(outDir, 'ray-native-profiles.json'), 'utf8'));
    assert.equal(catalog.schemaVersion, 1);
    assert.deepEqual(catalog.profiles.map((p) => p.id), EXPECTED_PROFILES.map((p) => p.id));
    assert.deepEqual(
      catalog.profiles.map((p) => p.params),
      EXPECTED_PROFILES.map((p) => ({ ...p.params })),
    );
    assert.deepEqual(
      catalog.profiles.map((p) => p.graphs.find((g) => g.id === 'direct').bytesPerPixel),
      EXPECTED_PROFILES.map((p) => p.directBytes),
      'direct strides 16/16/816',
    );
    assert.deepEqual(
      catalog.profiles.map((p) => p.graphs.find((g) => g.id === 'specular').bytesPerPixel),
      EXPECTED_PROFILES.map((p) => p.specularBytes),
      'specular strides 384/384/1024',
    );

    const sourcesRs = readFileSync(join(outDir, 'ray-native-profiles.rs'), 'utf8');
    const caps=Array.from(sourcesRs.matchAll(/\("([^"]+)", (true|false), (true|false), (true|false)\)/g),m=>[m[1],...m.slice(2).map(v=>v==='true')]);
    assert.deepEqual(caps,[{id:'full',params:DEFAULT_STAGED_PARAMS},...EXPECTED_PROFILES].map(p=>[p.id,p.params.worldGeometry,p.params.primaryWater,p.params.lineLighting]));
    const sourceIndex = Array.from(
      sourcesRs.matchAll(/\("([^"]+)", include_str!\("([^"]+)"\)\)/g),
    );
    const expectedSourcePaths = catalog.profiles.flatMap((profile) => [
      profile.traceFile,
      ...profile.graphs.flatMap((graph) => graph.stages.map((stage) => stage.file)),
      ...profile.passes.map((pass) => pass.file),
    ]);
    assert.deepEqual(sourceIndex.map((m) => m[1]), expectedSourcePaths);
    assert.ok(sourceIndex.every((m) => m[1] === m[2]), 'Rust source and include path must agree');

    const { ray: rawRay, manifest, window: shaderWindow } = await loadRayTransport('direct');
    const ray = manifest.createRuntimeRaySourceProvider(rawRay);
    const profileRoot = join(outDir, 'ray-profiles');
    const onDisk = listFilesRecursive(profileRoot).sort();
    const expectedDisk = EXPECTED_PROFILES.flatMap((profile) => [
      `${profile.id}/ray-trace.wgsl`,
      ...GRAPH_IDS.flatMap((graphId) =>
        stageFileNames(manifest, graphId).map((file) => `${profile.id}/${file}`)),
      ...ATOMIC_PASS_IDS.map((passId) => `${profile.id}/ray-${passId}.wgsl`),
    ]).sort();
    assert.deepEqual(onDisk, expectedDisk);
    assert.equal(onDisk.some((name) => /ray\.wgsl$|monolithic/.test(name)), false,
      'no monolithic profile export');

    const passInfos = Object.fromEntries(
      manifest.listRayPasses().map((pass) => [pass.id, pass]),
    );

    for (const profile of catalog.profiles) {
      const expected = EXPECTED_PROFILES.find((p) => p.id === profile.id);
      assert.equal(profile.traceFile, `ray-profiles/${profile.id}/ray-trace.wgsl`);
      assert.equal(readFileSync(join(outDir, profile.traceFile), 'utf8'),
        manifest.buildRayPassWGSL(ray, 'trace', profile.params));

      assert.deepEqual(profile.graphs.map((g) => g.id), [...GRAPH_IDS]);
      assert.deepEqual(profile.passes.map((p) => p.id), [...ATOMIC_PASS_IDS]);

      for (const graph of profile.graphs) {
        const shared = manifest[BUILDERS[graph.id]](ray, graph.params ?? profile.params);
        const contractStages = Array.from(graph.id === 'glass'
          ? manifest.getGlassTransportStages(profile.params)
          : graph.id === 'specular' ? manifest.getSpecularTransportStages(profile.params) : manifest[STAGE_LISTS[graph.id]]);
        assert.equal(graph.entryPoint, String(shared.manifest.entryPoint));
        assert.equal(graph.bytesPerPixel, shared.manifest.bytesPerPixel);
        if (graph.id === 'direct') assert.equal(graph.bytesPerPixel, expected.directBytes);
        if (graph.id === 'specular') assert.equal(graph.bytesPerPixel, expected.specularBytes);
        assert.deepEqual(graph.stageOrder, Array.from(shared.manifest.stageOrder, String));
        assert.deepEqual(graph.manifest, hostJson(shared.manifest));
        assert.deepEqual(
          graph.stages.map((s) => s.file.replace(`ray-profiles/${profile.id}/`, '')),
          stageFileNames(manifest, graph.id),
        );
        for (let i = 0; i < graph.stages.length; i++) {
          const stage = graph.stages[i];
          const contract = contractStages[i];
          assert.equal(stage.id, String(contract.id));
          assert.equal(stage.entryPoint, String(shared.manifest.entryPoint));
          assert.equal(stage.readonly, !!contract.readonly);
          assert.equal(stage.workgroupsZ, contract.workgroupsZ);
          const fileName = stage.file.replace(`ray-profiles/${profile.id}/`, '');
          // Module registration order can retain blank lines after overview pruning.
          // Compare every other byte, without normalizing tokens or expressions.
          const comparable = text => profile.params.globalRelief
            ? text.replace(/\n(?:[ \t]*\n)+/g, '\n') : text;
          assert.equal(
            comparable(readFileSync(join(outDir, stage.file), 'utf8')),
            comparable(shared.files[fileName]),
          );
        }
      }

      for (const pass of profile.passes) {
        assert.equal(pass.file, `ray-profiles/${profile.id}/ray-${pass.id}.wgsl`);
        assert.equal(pass.entryPoint, String(passInfos[pass.id].entryPoints.compute));
        let shared=manifest.buildRayPassWGSL(ray, pass.id, profile.params);
        const budgeted=pass.id==='atmosphere'
          && ['world-dry-relief', 'world-dry-regional-relief'].includes(profile.id);
        if(budgeted){
          shared=shaderWindow.EngineAtmosphereQueryBudget.build(shared,shaderWindow.EngineAtmosphereQueryBudget.DEFAULT_ERROR);
          shared=shaderWindow.EngineWgslModuleSelector.selectStageModuleSource(shared,pass.entryPoint);
        }
        const comparable = text => profile.params.globalRelief
          ? text.replace(/\n(?:[ \t]*\n)+/g, '\n') : text;
        const actual = readFileSync(join(outDir, pass.file), 'utf8');
        assert.equal(comparable(actual), comparable(shared));
        if(pass.id==='atmosphere')assert.equal(actual.includes('fn integrateAtmosphereSegmentBounded('),budgeted);
        if(budgeted&&process.env.AIR_WGSL_VALIDATOR){
          const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:actual,encoding:'utf8',timeout:30000});
          assert.equal(result.status,0,result.stderr||result.stdout||String(result.error));
        }
      }
    }

    const atomic = JSON.parse(readFileSync(join(outDir, 'ray-atomic-manifest.json'), 'utf8'));
    assert.equal(atomic.schemaVersion, 1);
    assert.deepEqual(atomic.passes.map((p) => p.id), [...ATOMIC_PASS_IDS]);
    for (const pass of atomic.passes) {
      assert.equal(pass.file, `ray-${pass.id}.wgsl`);
      assert.equal(pass.entryPoint, String(passInfos[pass.id].entryPoints.compute));
      assert.equal(
        readFileSync(join(outDir, pass.file), 'utf8'),
        manifest.buildRayPassWGSL(ray, pass.id, { maxSpheres: 32 }),
      );
    }
    const atomicRs = readFileSync(join(outDir, 'ray-atomic-sources.rs'), 'utf8');
    const atomicIndex = Array.from(
      atomicRs.matchAll(/\("([^"]+)", include_str!\("([^"]+)"\)\)/g),
    );
    assert.deepEqual(atomicIndex.map((m) => m[1]), atomic.passes.map((p) => p.file));
    assert.ok(atomicIndex.every((m) => m[1] === m[2]));

    // Default generic staged catalog remains original full capability set.
    const staged = JSON.parse(readFileSync(join(outDir, 'ray-staged-manifest.json'), 'utf8'));
    assert.equal(staged.schemaVersion, 1);
    assert.deepEqual(staged.params, { ...DEFAULT_STAGED_PARAMS });
    assert.equal(staged.subdirectory, 'ray-staged');
    assert.deepEqual(staged.graphs.map((g) => g.id), ['direct', 'glass', 'specular', 'glossy']);
    assert.equal(staged.graphs.find((g) => g.id === 'direct').bytesPerPixel, 816);
    assert.equal(staged.graphs.find((g) => g.id === 'specular').bytesPerPixel, 1024);
    for (const graph of staged.graphs) {
      const shared = manifest[BUILDERS[graph.id]](ray, graph.params ?? DEFAULT_STAGED_PARAMS);
      assert.deepEqual(graph.manifest, hostJson(shared.manifest));
      for (const stage of graph.stages) {
        const fileName = stage.file.replace(/^ray-staged\//, '');
        assert.equal(readFileSync(join(outDir, stage.file), 'utf8'), shared.files[fileName]);
      }
    }
    const stagedDisk = readdirSync(join(outDir, 'ray-staged')).sort();
    assert.ok(stagedDisk.includes('direct-prepare.wgsl'));
    assert.ok(stagedDisk.includes('glass-prepare.wgsl'));
    assert.ok(stagedDisk.includes('specular-prepare.wgsl'));
    assert.ok(stagedDisk.includes('glossy-prepare.wgsl'));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
