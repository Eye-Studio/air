import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { accessSync, existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OPTIONAL_LOD_LEVELS,
  STREAM_KEYS,
  buildLodPackageSidecar,
  buildSourceRigIdentity,
} from '../engine/character/lod-policy.mjs';
import {
  createBuildInfo,
  createCharacterLodPackageBuildMarker,
  injectCharacterLodPackageConfig,
} from '../tools/build-info.mjs';
import {
  CHARACTER_LOD_ARTIFACT_REL,
  CHARACTER_LOD_RUNTIME_LEAVES,
} from '../tools/character-lod-runtime-assets.mjs';
import {
  ACTUAL_STAGED_OUT,
  ACTUAL_STAGED_REVISION,
  DONOR_AUDIO_LEAF,
  DONOR_MOUNT_NAMES,
  LOOPBACK_HOST,
  createCharacterLodQaInProcessContext,
  main as serveMain,
  resolveCharacterLodQaTarget,
  runCharacterLodQaFixture,
  verifyCharacterLodQaServeProvenance,
} from '../tools/serve-character-lod-qa.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BAKED_V5 = join(root, 'assets/character/baked-v5');
const REAL_DONOR_DIST = 'D:/AirImClean/dist';
const REAL_DONOR_DIR_MOUNTS = Object.freeze(['assets', 'pkg', 'vendor', 'shaders']);
const REAL_DONOR_DZIN = join(REAL_DONOR_DIST, DONOR_AUDIO_LEAF);
const REAL_DONOR_WASM = join(REAL_DONOR_DIST, 'pkg', 'physics_wasm_bg.wasm');

function digest(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function contentHash10(buf) {
  return digest(buf).slice(0, 10);
}

async function writeLeaf(dir, leaf, bytes) {
  const abs = join(dir, leaf);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
}

async function buildFixturePackage(parent) {
  const packageDir = join(parent, 'lod-src');
  await mkdir(packageDir);

  const bakedManifest = JSON.parse(await readFile(join(BAKED_V5, 'manifest.json'), 'utf8'));
  const rig = buildSourceRigIdentity(bakedManifest);
  const sourceStreams = {};
  for (const key of STREAM_KEYS) {
    const bytes = Buffer.from(`source:${key}:qa-serve`);
    sourceStreams[key] = { bytes: bytes.length, sha256: digest(bytes) };
  }
  const levels = {};
  for (const level of OPTIONAL_LOD_LEVELS) {
    const streams = {};
    for (const key of STREAM_KEYS) {
      const payload = Buffer.from(`${level}:${key}:qa-serve-v1`);
      streams[key] = { bytes: payload.length, sha256: digest(payload) };
      await writeLeaf(packageDir, `${level}/${key}.bin`, payload);
    }
    levels[level] = {
      requestedTriangles: level === 'medium' ? 24 : 8,
      achievedTriangles: level === 'medium' ? 24 : 8,
      vertexCount: level === 'medium' ? 12 : 6,
      streams,
    };
  }
  const sidecar = buildLodPackageSidecar({ rig, sourceStreams, levels });
  await writeLeaf(
    packageDir,
    'lod-package.json',
    Buffer.from(`${JSON.stringify(sidecar, null, 2)}\n`),
  );
  return packageDir;
}

async function buildSyntheticArtifact(parent, revision = 'a'.repeat(40)) {
  const artifact = join(parent, 'staged');
  await mkdir(join(artifact, 'ground'), { recursive: true });
  await mkdir(join(artifact, CHARACTER_LOD_ARTIFACT_REL), { recursive: true });

  const prelude = Buffer.from('/* prelude synthetic */');
  const app = Buffer.from('/* app synthetic */');
  const character = Buffer.from('/* character synthetic */');
  const css = Buffer.from('/* css synthetic */');
  const worker = Buffer.from('/* worker synthetic */');
  const names = {
    prelude: `prelude.${contentHash10(prelude)}.js`,
    app: `app.${contentHash10(app)}.js`,
    character: `character.${contentHash10(character)}.js`,
    css: `styles.${contentHash10(css)}.css`,
    worker: `planet-detail-worker.${contentHash10(worker)}.js`,
  };
  await writeFile(join(artifact, names.prelude), prelude);
  await writeFile(join(artifact, names.app), app);
  await writeFile(join(artifact, names.character), character);
  await writeFile(join(artifact, names.css), css);
  await writeFile(join(artifact, names.worker), worker);

  const packageDir = await buildFixturePackage(parent);
  for (const leaf of CHARACTER_LOD_RUNTIME_LEAVES) {
    const bytes = await readFile(join(packageDir, leaf));
    await writeLeaf(join(artifact, CHARACTER_LOD_ARTIFACT_REL), leaf, bytes);
  }

  const marker = createCharacterLodPackageBuildMarker();
  const info = createBuildInfo({
    revision,
    dirty: false,
    builtAt: '2026-11-24T12:00:00.000Z',
    prelude: names.prelude,
    app: names.app,
    character: names.character,
    css: names.css,
    workers: { planetDetail: names.worker },
    characterLodPackage: marker,
  });
  await writeFile(join(artifact, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
  const ground = injectCharacterLodPackageConfig(
    '<!doctype html><html><head><title>ground</title></head><body></body></html>\n',
    marker,
  );
  await writeFile(join(artifact, 'ground', 'index.html'), ground);
  return { artifact, names, marker, info };
}

async function buildSyntheticDonor(parent, {
  withAppJsTrap = true,
  withLodTrap = true,
  withWasm = true,
} = {}) {
  const donor = join(parent, 'donor');
  for (const name of DONOR_MOUNT_NAMES) {
    await mkdir(join(donor, name), { recursive: true });
  }
  await writeFile(join(donor, 'assets', 'marker.bin'), Buffer.from('donor-asset'));
  if (withLodTrap) {
    await mkdir(join(donor, 'assets', 'character', 'lod-package'), { recursive: true });
    await writeFile(
      join(donor, 'assets', 'character', 'lod-package', 'lod-package.json'),
      Buffer.from('{"spoof":true}\n'),
    );
  }
  if (withAppJsTrap) {
    await writeFile(join(donor, 'assets', 'app.deadbeef01.js'), Buffer.from('donor-app-trap'));
    await writeFile(join(donor, 'assets', 'trap.html'), Buffer.from('<html>donor</html>'));
    await writeFile(join(donor, 'index.html'), Buffer.from('<html>landing</html>'));
  }
  if (withWasm) {
    await writeFile(join(donor, 'pkg', 'physics_wasm_bg.wasm'), Buffer.from('wasm-stub'));
    await writeFile(join(donor, 'pkg', 'physics_wasm.js'), Buffer.from('export default 1'));
  }
  await mkdir(join(donor, 'vendor', 'jolt-physics', 'dist'), { recursive: true });
  await writeFile(
    join(donor, 'vendor', 'jolt-physics', 'dist', 'jolt-physics.wasm-compat.js'),
    Buffer.from('vendor-jolt'),
  );
  await mkdir(join(donor, 'shaders', 'compute'), { recursive: true });
  await writeFile(join(donor, 'shaders', 'compute', 'demo.wgsl'), Buffer.from('// wgsl'));
  await writeFile(join(donor, 'audio', 'dzin.mp3'), Buffer.from('ID3synthetic'));
  return donor;
}

test('CLI default is no-run and loopback host stays pinned', async () => {
  const result = await serveMain([]);
  assert.equal(result.listen, 'not-run');
  assert.equal(LOOPBACK_HOST, '127.0.0.1');
  assert.deepEqual([...DONOR_MOUNT_NAMES], ['assets', 'pkg', 'vendor', 'shaders', 'audio']);
  assert.equal(DONOR_AUDIO_LEAF, 'dzin.mp3');
});

test('synthetic in-process: ground/manifest/bundles/LOD from staged; donor RO mounts; no JS/HTML fallback', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'air-lod-qa-serve-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const { artifact, names } = await buildSyntheticArtifact(parent);
  const donor = await buildSyntheticDonor(parent);

  const qa = await createCharacterLodQaInProcessContext({
    outDir: artifact,
    donorDir: donor,
  });
  assert.equal(qa.listen, 'not-run');
  assert.equal(qa.lodInventory.length, 13);

  const ground = await runCharacterLodQaFixture(qa.ctx, '/ground/');
  assert.equal(ground.status, 200);
  assert.equal(ground.source, 'staged-ground');
  assert.match(ground.body.toString('utf8'), /__AIR_CHARACTER_LOD_PACKAGE__/);

  const manifest = await runCharacterLodQaFixture(qa.ctx, '/build-info.json');
  assert.equal(manifest.status, 200);
  assert.equal(manifest.source, 'staged-manifest');

  const app = await runCharacterLodQaFixture(qa.ctx, `/${names.app}`);
  assert.equal(app.status, 200);
  assert.equal(app.source, 'staged-bundle');
  assert.equal(app.body.toString('utf8'), '/* app synthetic */');

  const lod = await runCharacterLodQaFixture(
    qa.ctx,
    `/${CHARACTER_LOD_ARTIFACT_REL}/lod-package.json`,
  );
  assert.equal(lod.status, 200);
  assert.equal(lod.source, 'staged-lod');
  assert.doesNotMatch(lod.body.toString('utf8'), /spoof/);

  const donorAsset = await runCharacterLodQaFixture(qa.ctx, '/assets/marker.bin');
  assert.equal(donorAsset.status, 200);
  assert.equal(donorAsset.source, 'donor-assets');

  const wasm = await runCharacterLodQaFixture(qa.ctx, '/pkg/physics_wasm_bg.wasm');
  assert.equal(wasm.status, 200);
  assert.equal(wasm.source, 'donor-pkg');
  assert.equal(wasm.body.toString('utf8'), 'wasm-stub');

  const audio = await runCharacterLodQaFixture(qa.ctx, '/audio/dzin.mp3');
  assert.equal(audio.status, 200);
  assert.equal(audio.source, 'donor-audio');
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/audio/other.mp3')).status, 404);

  // No donor JS/HTML fallback for app surface / landing / spoofed LOD.
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/')).status, 404);
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/index.html')).status, 404);
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/assets/trap.html')).status, 404);
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/assets/app.deadbeef01.js')).status, 404);
  assert.equal(
    (await runCharacterLodQaFixture(
      qa.ctx,
      `/${CHARACTER_LOD_ARTIFACT_REL}/lod-package.json`,
    )).source,
    'staged-lod',
  );
  const spoofLeaf = await resolveCharacterLodQaTarget(
    `/${CHARACTER_LOD_ARTIFACT_REL}/validation.json`,
    qa.ctx,
  );
  assert.equal(spoofLeaf.status, 404);

  // Refuse imagery stage-meta coupling on synthetic out.
  await writeFile(join(artifact, 'stage-meta.json'), '{"scope":"nope"}\n');
  await assert.rejects(
    () => verifyCharacterLodQaServeProvenance(artifact, { donorDir: donor }),
    /stage-meta/,
  );
});

test('actual staged artifact in-process when readable (no listen/browser/GPU)', async (t) => {
  const unresolved = [];
  try {
    accessSync(ACTUAL_STAGED_OUT);
  } catch {
    unresolved.push(`actual-out-unreadable:${ACTUAL_STAGED_OUT}`);
    assert.ok(unresolved.length >= 1);
    t.diagnostic(unresolved.join('; '));
    return;
  }

  const parent = await mkdtemp(join(tmpdir(), 'air-lod-qa-actual-'));
  t.after(() => rm(parent, { recursive: true, force: true }));

  // Explicit real layout: dir mounts + root dzin.mp3 (not audio/). Never treat
  // missing root audio as ok, and never silently pass synthetic as real data.
  const realDonorOk = REAL_DONOR_DIR_MOUNTS.every((name) => (
    existsSync(join(REAL_DONOR_DIST, name))
  )) && existsSync(REAL_DONOR_DZIN);

  let donorMounts = null;
  let usedRealDonor = false;
  if (realDonorOk) {
    usedRealDonor = true;
    donorMounts = {
      assets: join(REAL_DONOR_DIST, 'assets'),
      pkg: join(REAL_DONOR_DIST, 'pkg'),
      vendor: join(REAL_DONOR_DIST, 'vendor'),
      shaders: join(REAL_DONOR_DIST, 'shaders'),
      // Single-file audio mount — not the donor root (would expose old JS/HTML).
      audio: REAL_DONOR_DZIN,
    };
  } else {
    const donor = await buildSyntheticDonor(parent);
    donorMounts = Object.fromEntries(
      DONOR_MOUNT_NAMES.map((name) => [name, join(donor, name)]),
    );
    unresolved.push(`real-donor-incomplete:${REAL_DONOR_DIST}`);
  }

  const qa = await createCharacterLodQaInProcessContext({
    outDir: ACTUAL_STAGED_OUT,
    donorMounts,
    expectRevision: ACTUAL_STAGED_REVISION,
  });
  assert.equal(qa.revision, ACTUAL_STAGED_REVISION);
  assert.equal(qa.marker.present, true);
  assert.equal(qa.marker.activated, false);
  assert.equal(qa.lodInventory.length, 13);
  assert.equal(qa.listen, 'not-run');

  const ground = await runCharacterLodQaFixture(qa.ctx, '/ground/');
  assert.equal(ground.status, 200);
  assert.equal(ground.source, 'staged-ground');
  assert.match(ground.body.toString('utf8'), /"activated":false/);

  const appName = qa.bundles.app;
  const app = await runCharacterLodQaFixture(qa.ctx, `/${appName}`);
  assert.equal(app.status, 200);
  assert.equal(app.source, 'staged-bundle');
  assert.equal(contentHash10(app.body), appName.split('.')[1]);

  const lod = await runCharacterLodQaFixture(
    qa.ctx,
    `/${CHARACTER_LOD_ARTIFACT_REL}/medium/position.bin`,
  );
  assert.equal(lod.status, 200);
  assert.equal(lod.source, 'staged-lod');
  assert.equal(lod.sha256, qa.lodInventory.find((e) => e.leaf === 'medium/position.bin').sha256);

  // Old donor JS/HTML must never surface on the app path.
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/')).status, 404);
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/index.html')).status, 404);
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/assets/app.deadbeef01.js')).status, 404);
  assert.equal((await runCharacterLodQaFixture(qa.ctx, '/assets/trap.html')).status, 404);

  if (usedRealDonor) {
    const expectedWasm = await readFile(REAL_DONOR_WASM);
    const wasm = await runCharacterLodQaFixture(qa.ctx, '/pkg/physics_wasm_bg.wasm');
    assert.equal(wasm.status, 200);
    assert.equal(wasm.source, 'donor-pkg');
    assert.equal(wasm.contentType, 'application/wasm');
    assert.equal(wasm.sha256, digest(expectedWasm));
    assert.deepEqual(wasm.body, expectedWasm);

    const expectedAudio = await readFile(REAL_DONOR_DZIN);
    const audio = await runCharacterLodQaFixture(qa.ctx, `/audio/${DONOR_AUDIO_LEAF}`);
    assert.equal(audio.status, 200);
    assert.equal(audio.source, 'donor-audio');
    assert.equal(audio.contentType, 'audio/mpeg');
    assert.equal(audio.sha256, digest(expectedAudio));
    assert.deepEqual(audio.body, expectedAudio);
    // Constrained audio: no other leaf under /audio from root-file mount.
    assert.equal((await runCharacterLodQaFixture(qa.ctx, '/audio/other.mp3')).status, 404);
  } else {
    // Synthetic donor fallback is compatibility only — not a real-data pass.
    unresolved.push('actual-real-donor-bodies-not-asserted');
  }

  // Still no listen in this batch.
  assert.equal(qa.listen, 'not-run');
  if (unresolved.length) t.diagnostic(`unresolved:${unresolved.join(';')}`);
});

test('verify rejects dirty revision and missing donor mount', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'air-lod-qa-reject-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const { artifact, info } = await buildSyntheticArtifact(parent, 'c'.repeat(40));
  const donor = await buildSyntheticDonor(parent);

  const dirty = { ...info, dirty: true };
  await writeFile(join(artifact, 'build-info.json'), `${JSON.stringify(dirty, null, 2)}\n`);
  await assert.rejects(
    () => verifyCharacterLodQaServeProvenance(artifact, { donorDir: donor }),
    /dirty:false/,
  );

  // Restore clean info then drop audio mount.
  await writeFile(join(artifact, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
  await rm(join(donor, 'audio'), { recursive: true, force: true });
  await assert.rejects(
    () => verifyCharacterLodQaServeProvenance(artifact, { donorDir: donor }),
    /Donor mount/,
  );
});
