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

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const realGenerated = join(root, 'native/shaders/generated');
const validator = process.env.AIR_WGSL_VALIDATOR;

const EXPECTED = Object.freeze({
  direct: {
    entryPoint: 'directMain',
    bytesPerPixel: 816,
    stageOrder: ['prepare', 'lighting', 'solarVisibility', 'solarLighting', 'compose'],
    files: [
      'direct-prepare.wgsl',
      'direct-lighting.wgsl',
      'direct-solar-visibility.wgsl',
      'direct-solar-lighting.wgsl',
      'direct-compose.wgsl',
    ],
  },
  glass: {
    entryPoint: 'glassMain',
    bytesPerPixel: 3024,
    stageOrder: ['prepare', 'expand', 'lighting', 'solarLighting', 'compose'],
    files: [
      'glass-prepare.wgsl',
      'glass-expand.wgsl',
      'glass-lighting.wgsl',
      'glass-solar-lighting.wgsl',
      'glass-compose.wgsl',
    ],
  },
  specular: {
    entryPoint: 'specularMain',
    bytesPerPixel: 1024,
    stageOrder: ['prepare', 'expand', 'lighting', 'solarLighting', 'compose'],
    files: [
      'specular-prepare.wgsl',
      'specular-expand.wgsl',
      'specular-lighting.wgsl',
      'specular-solar-lighting.wgsl',
      'specular-compose.wgsl',
    ],
  },
  glossy: {
    entryPoint: 'glossyMain',
    bytesPerPixel: 5344,
    stageOrder: ['prepare', 'center', 'rays', 'expand', 'lighting', 'compose'],
    files: [
      'glossy-prepare.wgsl',
      'glossy-center.wgsl',
      'glossy-rays.wgsl',
      'glossy-expand.wgsl',
      'glossy-lighting.wgsl',
      'glossy-compose.wgsl',
    ],
  },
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
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-staged-'));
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

test('assemble --out-dir exports schemaVersion1 staged graphs without mutating real generated/', () => {
  const { outDir, before, after, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    assert.deepEqual(after, before, 'real native/shaders/generated must stay untouched');

    const manifestPath = join(outDir, 'ray-staged-manifest.json');
    assert.ok(existsSync(manifestPath), 'ray-staged-manifest.json');
    const stagedManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(stagedManifest.schemaVersion, 1);
    assert.deepEqual(stagedManifest.params, {
      maxSpheres: 32,
      worldGeometry: true,
      primaryWater: true,
      lineLighting: true,
    });
    assert.equal(stagedManifest.subdirectory, 'ray-staged');
    const embedded = readFileSync(join(outDir, 'ray-staged-sources.rs'), 'utf8');
    const embeddedFiles = Array.from(embedded.matchAll(/\("([^"]+)", include_str!\("([^"]+)"\)\)/g));
    assert.deepEqual(embeddedFiles.map(match => match[1]), stagedManifest.graphs.flatMap(graph => graph.stages.map(stage => stage.file)));
    assert.ok(embeddedFiles.every(match => match[1] === match[2]), 'Rust source and include path must agree');
    assert.ok(Array.isArray(stagedManifest.graphs));
    assert.deepEqual(
      stagedManifest.graphs.map((g) => g.id),
      ['direct', 'glass', 'specular', 'glossy'],
    );

    for (const graph of stagedManifest.graphs) {
      const expected = EXPECTED[graph.id];
      assert.ok(expected, graph.id);
      assert.equal(graph.entryPoint, expected.entryPoint);
      assert.equal(graph.bytesPerPixel, expected.bytesPerPixel);
      assert.deepEqual(graph.stageOrder, expected.stageOrder);
      assert.deepEqual(graph.manifest.stageOrder, expected.stageOrder);
      assert.equal(graph.manifest.entryPoint, expected.entryPoint);
      assert.equal(graph.manifest.bytesPerPixel, expected.bytesPerPixel);
      assert.ok(graph.manifest.tileABI, `${graph.id} tileABI`);
      assert.deepEqual(
        graph.stages.map((s) => s.file.replace(/^ray-staged\//, '')),
        expected.files,
      );
      for (const stage of graph.stages) {
        assert.equal(stage.entryPoint, expected.entryPoint);
        const abs = join(outDir, stage.file);
        assert.ok(existsSync(abs), stage.file);
        assert.match(readFileSync(abs, 'utf8'), /@compute|fn\s+\w+Main/);
      }
    }

    // Plain monolithic/pro outputs still emitted under the explicit out dir.
    for (const name of ['ray.wgsl', 'post.wgsl', 'blit.wgsl', 'ray-trace.wgsl', 'ray-direct.wgsl']) {
      assert.ok(existsSync(join(outDir, name)), name);
    }
    assert.equal(existsSync(join(outDir, 'ray-staged', 'ray-direct.wgsl')), false);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('canonical stage sets, order and strides match shared TRANSPORT_STAGES contracts', () => {
  const { outDir, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    const stagedManifest = JSON.parse(
      readFileSync(join(outDir, 'ray-staged-manifest.json'), 'utf8'),
    );
    const disk = readdirSync(join(outDir, 'ray-staged')).sort();
    const expectedDisk = Object.values(EXPECTED).flatMap((g) => g.files).sort();
    assert.deepEqual(disk, expectedDisk);

    for (const graph of stagedManifest.graphs) {
      const expected = EXPECTED[graph.id];
      assert.deepEqual(graph.stageOrder, expected.stageOrder);
      assert.equal(graph.bytesPerPixel, expected.bytesPerPixel);
      assert.equal(graph.manifest.bytesPerPixel % 16, 0);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('optional Naga compile of staged exports when AIR_WGSL_VALIDATOR is set', {
  skip: !validator || !existsSync(validator),
}, () => {
  const { outDir, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    const stagedDir = join(outDir, 'ray-staged');
    for (const name of readdirSync(stagedDir).sort()) {
      const code = readFileSync(join(stagedDir, name), 'utf8');
      const check = spawnSync(validator, [], {
        input: code,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60000,
      });
      assert.ifError(check.error);
      assert.equal(check.status, 0, `${name}: ${check.stderr}${check.stdout}`);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('native export contains exactly the shared stage bodies and graph metadata', async () => {
  const { outDir, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr}${result.stdout}`);
    const catalog = JSON.parse(readFileSync(join(outDir, 'ray-staged-manifest.json'), 'utf8'));
    const { ray: rawRay, manifest } = await loadRayTransport('direct');
    const ray = manifest.createRuntimeRaySourceProvider(rawRay);
    const compositeParams = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
      primaryWater: false, primarySkyDeferred: true };
    const composite = readFileSync(join(outDir, 'atmosphere-composite-cooperative.wgsl'), 'utf8');
    assert.equal(composite, ray.createAtmosphereCooperativeCompositePassWGSL(
      manifest.buildRayPassWGSL(ray, 'atmosphere', compositeParams),
      { worldGeometry: true, primaryWater: false, clouds: false, primarySkyDeferred: true }));
    assert.ok(composite.includes('fn getPrimarySkyColorResolved('));
    assert.ok(composite.includes('return stars * STAR_RADIANCE_SCALE;'));
    assert.ok(!composite.includes('cameraSunFade'), 'cooperative resolved sky must also use runtime radiometry');
    const nativeY = source => source.replace('  baseUv.y = -baseUv.y;\n', '  // native: skip browser canvas Y flip\n');
    for (const graph of catalog.graphs) {
      const kind = graph.id[0].toUpperCase() + graph.id.slice(1);
      const shared = manifest[`build${kind}TransportWGSL`](ray, graph.params ?? catalog.params);
      assert.deepEqual(graph.manifest, JSON.parse(JSON.stringify(shared.manifest)));
      for (const stage of graph.stages) {
        const file = stage.file.replace(/^ray-staged\//, '');
        assert.equal(readFileSync(join(outDir, stage.file), 'utf8'), shared.files[file]);
      }
    }
    assert.equal(readFileSync(join(outDir, 'ray.wgsl'), 'utf8'),
      nativeY(manifest.buildRayPassWGSL(ray, 'monolithic', { maxSpheres: 32 })));
    for (const pass of manifest.PRO_RENDER_PASS_ORDER) {
      assert.equal(readFileSync(join(outDir, `ray-${pass}.wgsl`), 'utf8'),
        manifest.buildRayPassWGSL(ray, pass, {maxSpheres:32}));
    }
  } finally { rmSync(outDir, { recursive: true, force: true }); }
});

test('invalid CLI flags reject before touching default generated outputs', () => {
  const before = snapshotGenerated();
  for (const args of [['--unknown'], ['--out-dir'], ['--out-dir='], ['--out-dir=a', '--out-dir=b']]) {
    const result = spawnSync(process.execPath, [assembleScript, ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.notEqual(result.status, 0);
    assert.deepEqual(snapshotGenerated(), before);
  }
});

test('native build watches authored shader inputs rather than generated outputs', () => {
  const build = readFileSync(join(root, 'native/build.rs'), 'utf8');
  assert.doesNotMatch(build, /rerun-if-changed=shaders\/native-blit\.wgsl/);
  assert.match(build, /rerun-if-changed=\.\.\/shaders\/webgpu/);
  assert.doesNotMatch(build, /println!\("cargo:rerun-if-changed=.*(?:generated|wgsl_path)/);
});

test('Cargo assembles and embeds shaders from its isolated output directory', () => {
  const build = readFileSync(join(root, 'native/build.rs'), 'utf8');
  const profile = readFileSync(join(root, 'native/src/gfx/shader_profile.rs'), 'utf8');
  assert.match(build, /var_os\("OUT_DIR"\)[^\n]*\.join\("air-shaders"\)/);
  assert.match(build, /\.arg\("--out-dir"\)\s*\.arg\(&generated\)/);
  assert.match(build, /validate_profile_wgsl\(&generated\)/);
  assert.match(profile, /env!\("OUT_DIR"\),\s*"\/air-shaders\/ray-native-profiles\.rs"/);
  assert.doesNotMatch(build + profile, /shaders\/generated/);
});
