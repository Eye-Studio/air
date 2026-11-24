import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
  CHARACTER_LOD_PACKAGE_ARTIFACT_REL,
  createBuildInfo,
} from '../tools/build-info.mjs';
import {
  CHARACTER_LOD_ARTIFACT_REL,
  CHARACTER_LOD_RUNTIME_BUILD_OWNERS,
  CHARACTER_LOD_RUNTIME_LEAVES,
} from '../tools/character-lod-runtime-assets.mjs';
import { stageCharacterLodWebArtifact } from '../tools/stage-character-lod-web.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BAKED_V5 = join(root, 'assets/character/baked-v5');

function digest(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function writeLeaf(dir, leaf, bytes) {
  const abs = join(dir, leaf);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
}

async function buildFixturePackage(t) {
  const parent = await mkdtemp(join(tmpdir(), 'air-lod-web-stage-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const packageDir = join(parent, 'pkg');
  await mkdir(packageDir);

  const bakedManifest = JSON.parse(await readFile(join(BAKED_V5, 'manifest.json'), 'utf8'));
  const rig = buildSourceRigIdentity(bakedManifest);

  const sourceStreams = {};
  for (const key of STREAM_KEYS) {
    const bytes = Buffer.from(`source:${key}:fixture`);
    sourceStreams[key] = { bytes: bytes.length, sha256: digest(bytes) };
  }

  const levels = {};
  for (const level of OPTIONAL_LOD_LEVELS) {
    const streams = {};
    for (const key of STREAM_KEYS) {
      const payload = Buffer.from(`${level}:${key}:fixture-v1`);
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

  const sidecar = buildLodPackageSidecar({
    rig,
    sourceStreams,
    levels,
  });
  await writeLeaf(
    packageDir,
    'lod-package.json',
    Buffer.from(`${JSON.stringify(sidecar, null, 2)}\n`),
  );
  await writeLeaf(packageDir, 'validation.json', Buffer.from('{"cookOnly":true}\n'));
  return { parent, packageDir, sidecar };
}

async function buildSyntheticArtifact(parent, revision = 'b'.repeat(40)) {
  const artifact = join(parent, 'dist');
  await mkdir(join(artifact, 'ground'), { recursive: true });
  const info = createBuildInfo({
    revision,
    dirty: false,
    builtAt: '2026-11-24T12:00:00.000Z',
    app: 'app.0123456789.js',
    character: 'character.0123456789.js',
    css: 'styles.0123456789.css',
    prelude: 'prelude.0123456789.js',
  });
  await writeFile(join(artifact, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
  await writeFile(
    join(artifact, 'ground', 'index.html'),
    '<!doctype html><html><head><title>ground</title></head><body></body></html>\n',
  );
  await writeFile(
    join(artifact, 'index.html'),
    '<!doctype html><html><head><title>landing</title></head><body></body></html>\n',
  );
  return { artifact, info };
}

test('exact leaf inventory is 13 and web staging owner is post-build CLI', () => {
  assert.equal(CHARACTER_LOD_ARTIFACT_REL, CHARACTER_LOD_PACKAGE_ARTIFACT_REL);
  assert.equal(CHARACTER_LOD_RUNTIME_LEAVES.length, 13);
  assert.equal(CHARACTER_LOD_RUNTIME_LEAVES[0], 'lod-package.json');
  assert.match(CHARACTER_LOD_RUNTIME_BUILD_OWNERS.webArtifactStaging, /stage-character-lod-web/);
  assert.doesNotMatch(CHARACTER_LOD_RUNTIME_BUILD_OWNERS.webArtifactStaging, /build\.mjs --character-lod-package/);
  const stageSrc = readFileSync(join(root, 'tools/stage-character-lod-web.mjs'), 'utf8');
  assert.match(stageSrc, /stageCharacterLodWebArtifact/);
  assert.doesNotMatch(stageSrc, /from ['"].*character-lod-cook/);
  const runtimeSrc = readFileSync(join(root, 'tools/character-lod-runtime-assets.mjs'), 'utf8');
  assert.doesNotMatch(runtimeSrc, /from ['"].*character-lod-cook/);
  assert.match(runtimeSrc, /from ['"].*lod-package-loader/);
  assert.match(runtimeSrc, /from ['"].*lod-policy/);
});

test('absent package input leaves already-built artifact unchanged', async (t) => {
  const { parent } = await buildFixturePackage(t);
  const { artifact, info } = await buildSyntheticArtifact(parent);
  const beforeInfo = await readFile(join(artifact, 'build-info.json'), 'utf8');
  const beforeGround = await readFile(join(artifact, 'ground', 'index.html'), 'utf8');

  const omitted = await stageCharacterLodWebArtifact({
    artifactRoot: artifact,
    packageSource: null,
  });
  assert.equal(omitted.ok, true);
  assert.equal(omitted.staged, false);
  assert.equal(omitted.changed, false);
  assert.equal(omitted.present, false);
  assert.deepEqual(omitted.inventory, []);

  assert.equal(await readFile(join(artifact, 'build-info.json'), 'utf8'), beforeInfo);
  assert.equal(await readFile(join(artifact, 'ground', 'index.html'), 'utf8'), beforeGround);
  assert.equal(JSON.parse(beforeInfo).revision, info.revision);
  assert.equal(Object.hasOwn(JSON.parse(beforeInfo), 'characterLodPackage'), false);
});

test('packaged stage copies 13 leaves, preserves revision, publishes marker, injects once', async (t) => {
  const { parent, packageDir } = await buildFixturePackage(t);
  const revision = 'c'.repeat(40);
  const { artifact } = await buildSyntheticArtifact(parent, revision);

  const staged = await stageCharacterLodWebArtifact({
    artifactRoot: artifact,
    packageSource: packageDir,
  });
  assert.equal(staged.ok, true);
  assert.equal(staged.staged, true);
  assert.equal(staged.changed, true);
  assert.equal(staged.inventory.length, 13);
  assert.equal(staged.revision, revision);
  assert.equal(staged.marker.activated, false);
  assert.equal(staged.marker.artifactRel, CHARACTER_LOD_ARTIFACT_REL);

  for (const leaf of CHARACTER_LOD_RUNTIME_LEAVES) {
    const bytes = await readFile(join(artifact, CHARACTER_LOD_ARTIFACT_REL, leaf));
    assert.ok(bytes.length > 0);
  }
  await assert.rejects(
    () => readFile(join(artifact, CHARACTER_LOD_ARTIFACT_REL, 'validation.json')),
    /ENOENT/,
  );

  const info = JSON.parse(await readFile(join(artifact, 'build-info.json'), 'utf8'));
  assert.equal(info.revision, revision);
  assert.deepEqual(info.characterLodPackage, staged.marker);

  const ground = await readFile(join(artifact, 'ground', 'index.html'), 'utf8');
  assert.match(ground, /window\.__AIR_CHARACTER_LOD_PACKAGE__/);
  assert.equal(ground.split('__AIR_CHARACTER_LOD_PACKAGE__').length - 1, 1);

  const landing = await readFile(join(artifact, 'index.html'), 'utf8');
  assert.doesNotMatch(landing, /__AIR_CHARACTER_LOD_PACKAGE__/);

  // Re-stage / re-inject must not duplicate the script tag.
  const again = await stageCharacterLodWebArtifact({
    artifactRoot: artifact,
    packageSource: packageDir,
  });
  assert.equal(again.ok, true);
  const groundAgain = await readFile(join(artifact, 'ground', 'index.html'), 'utf8');
  assert.equal(groundAgain.split('__AIR_CHARACTER_LOD_PACKAGE__').length - 1, 1);
  assert.equal(JSON.parse(await readFile(join(artifact, 'build-info.json'), 'utf8')).revision, revision);
});

test('corrupt package is rejected before artifact mutation', async (t) => {
  const { parent, packageDir } = await buildFixturePackage(t);
  const { artifact } = await buildSyntheticArtifact(parent);
  const beforeInfo = await readFile(join(artifact, 'build-info.json'), 'utf8');
  const beforeGround = await readFile(join(artifact, 'ground', 'index.html'), 'utf8');

  const corruptPkg = join(parent, 'corrupt-pkg');
  await mkdir(corruptPkg, { recursive: true });
  for (const leaf of CHARACTER_LOD_RUNTIME_LEAVES) {
    await writeLeaf(corruptPkg, leaf, await readFile(join(packageDir, leaf)));
  }
  const tampered = await readFile(join(corruptPkg, 'medium/indices.bin'));
  tampered[0] ^= 0xff;
  await writeFile(join(corruptPkg, 'medium/indices.bin'), tampered);

  await assert.rejects(
    () => stageCharacterLodWebArtifact({
      artifactRoot: artifact,
      packageSource: corruptPkg,
    }),
    /Corrupt optional character LOD package/,
  );

  assert.equal(await readFile(join(artifact, 'build-info.json'), 'utf8'), beforeInfo);
  assert.equal(await readFile(join(artifact, 'ground', 'index.html'), 'utf8'), beforeGround);
  await assert.rejects(
    () => readFile(join(artifact, CHARACTER_LOD_ARTIFACT_REL, 'lod-package.json')),
    /ENOENT/,
  );
});
