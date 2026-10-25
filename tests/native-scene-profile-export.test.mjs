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
    bytesPerPixel: 16,
  }),
  Object.freeze({
    id: 'world-dry',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: false,
    }),
    bytesPerPixel: 16,
  }),
  Object.freeze({
    id: 'world-water',
    params: Object.freeze({
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: true,
      lineLighting: false,
    }),
    bytesPerPixel: 816,
  }),
]);

const DIRECT_FILES = Object.freeze([
  'direct-prepare.wgsl',
  'direct-lighting.wgsl',
  'direct-solar-visibility.wgsl',
  'direct-solar-lighting.wgsl',
  'direct-compose.wgsl',
]);

const DEFAULT_STAGED_PARAMS = Object.freeze({
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: true,
  lineLighting: true,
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
    timeout: 120000,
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

test('native scene profiles export exact params, bytes, sources and shared WGSL', async () => {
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
      catalog.profiles.map((p) => p.graphs[0].bytesPerPixel),
      EXPECTED_PROFILES.map((p) => p.bytesPerPixel),
      'byte strides 16/16/816',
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
    ]);
    assert.deepEqual(sourceIndex.map((m) => m[1]), expectedSourcePaths);
    assert.ok(sourceIndex.every((m) => m[1] === m[2]), 'Rust source and include path must agree');

    const { ray, manifest } = await loadRayTransport('direct');
    const profileRoot = join(outDir, 'ray-profiles');
    const onDisk = listFilesRecursive(profileRoot);
    const expectedDisk = EXPECTED_PROFILES.flatMap((profile) => [
      `${profile.id}/ray-trace.wgsl`,
      ...DIRECT_FILES.map((file) => `${profile.id}/${file}`),
    ]).sort();
    assert.deepEqual(onDisk, expectedDisk);
    assert.equal(onDisk.some((name) => /glass|specular|glossy/.test(name)), false,
      'unsupported filenames absent');

    for (const profile of catalog.profiles) {
      const expected = EXPECTED_PROFILES.find((p) => p.id === profile.id);
      assert.equal(profile.traceFile, `ray-profiles/${profile.id}/ray-trace.wgsl`);
      assert.equal(readFileSync(join(outDir, profile.traceFile), 'utf8'),
        manifest.buildRayPassWGSL(ray, 'trace', profile.params));

      assert.equal(profile.graphs.length, 1);
      const graph = profile.graphs[0];
      assert.equal(graph.id, 'direct');
      assert.equal(graph.entryPoint, 'directMain');
      assert.equal(graph.bytesPerPixel, expected.bytesPerPixel);
      assert.deepEqual(graph.stageOrder, [
        'prepare', 'lighting', 'solarVisibility', 'solarLighting', 'compose',
      ]);

      const shared = manifest.buildDirectTransportWGSL(ray, profile.params);
      assert.deepEqual(graph.manifest, JSON.parse(JSON.stringify(shared.manifest)));
      assert.deepEqual(
        graph.stages.map((s) => s.file.replace(`ray-profiles/${profile.id}/`, '')),
        DIRECT_FILES,
      );
      for (const stage of graph.stages) {
        assert.equal(stage.entryPoint, 'directMain');
        const fileName = stage.file.replace(`ray-profiles/${profile.id}/`, '');
        assert.equal(
          readFileSync(join(outDir, stage.file), 'utf8'),
          shared.files[fileName],
        );
      }
    }

    // Default generic staged catalog remains original full capability set.
    const staged = JSON.parse(readFileSync(join(outDir, 'ray-staged-manifest.json'), 'utf8'));
    assert.equal(staged.schemaVersion, 1);
    assert.deepEqual(staged.params, { ...DEFAULT_STAGED_PARAMS });
    assert.equal(staged.subdirectory, 'ray-staged');
    assert.deepEqual(staged.graphs.map((g) => g.id), ['direct', 'glass', 'specular', 'glossy']);
    assert.equal(staged.graphs.find((g) => g.id === 'direct').bytesPerPixel, 816);
    const stagedDisk = readdirSync(join(outDir, 'ray-staged')).sort();
    assert.ok(stagedDisk.includes('direct-prepare.wgsl'));
    assert.ok(stagedDisk.includes('glass-prepare.wgsl'));
    assert.ok(stagedDisk.includes('specular-prepare.wgsl'));
    assert.ok(stagedDisk.includes('glossy-prepare.wgsl'));
    assert.equal(existsSync(join(outDir, 'ray-profiles', 'lab', 'glass-prepare.wgsl')), false);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
