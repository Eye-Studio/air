import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHARACTER_LOD_PACKAGE_ARTIFACT_REL,
  createBuildInfo,
  createCharacterLodPackageBuildMarker,
  injectCharacterLodPackageConfig,
  validateCharacterLodPackageBuildMarker,
} from '../tools/build-info.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const buildSource = readFileSync(join(repoRoot, 'tools/build.mjs'), 'utf8');

const fixture = {
  revision: 'a'.repeat(40),
  dirty: false,
  builtAt: '2026-11-18T12:00:00.000Z',
  app: 'app.0123456789.js',
  character: 'character.0123456789.js',
  css: 'styles.0123456789.css',
};

test('schemaVersion 1 remains valid without prelude for deploy/verify consumers', () => {
  const info = createBuildInfo(fixture);
  assert.equal(info.schemaVersion, 1);
  assert.deepEqual(Object.keys(info.bundles), ['app', 'character', 'css']);
  assert.equal(Object.hasOwn(info.bundles, 'prelude'), false);
  assert.equal(Object.hasOwn(info, 'characterLodPackage'), false);
});

test('optional prelude is validated and recorded without a schema bump', () => {
  const prelude = 'prelude.abcdef0123.js';
  const info = createBuildInfo({ ...fixture, prelude });
  assert.equal(info.schemaVersion, 1);
  assert.deepEqual(info.bundles, {
    prelude,
    app: fixture.app,
    character: fixture.character,
    css: fixture.css,
  });
  for (const bad of [
    'prelude.js',
    'app.0123456789.js',
    'prelude.0123456789.css',
    '../prelude.0123456789.js',
    'Prelude.0123456789.js',
  ]) {
    assert.throws(() => createBuildInfo({ ...fixture, prelude: bad }), /prelude bundle/);
  }
});

test('character LOD package marker is omitted unless staged; activated stays false', () => {
  const marker = createCharacterLodPackageBuildMarker();
  assert.deepEqual(marker, {
    present: true,
    optional: true,
    activated: false,
    artifactRel: CHARACTER_LOD_PACKAGE_ARTIFACT_REL,
  });
  assert.equal(CHARACTER_LOD_PACKAGE_ARTIFACT_REL, 'assets/character/lod-package');
  const unpacked = createBuildInfo(fixture);
  assert.equal(Object.hasOwn(unpacked, 'characterLodPackage'), false);
  const packed = createBuildInfo({ ...fixture, characterLodPackage: marker });
  assert.deepEqual(packed.characterLodPackage, marker);
  assert.equal(packed.characterLodPackage.activated, false);
  for (const bad of [
    { present: false, optional: true, activated: false, artifactRel: CHARACTER_LOD_PACKAGE_ARTIFACT_REL },
    { present: true, optional: true, activated: true, artifactRel: CHARACTER_LOD_PACKAGE_ARTIFACT_REL },
    { present: true, optional: true, activated: false, artifactRel: 'other' },
    { present: true, activated: false, artifactRel: CHARACTER_LOD_PACKAGE_ARTIFACT_REL },
  ]) {
    assert.throws(() => validateCharacterLodPackageBuildMarker(bad), /LOD package build marker/);
    assert.throws(() => createBuildInfo({ ...fixture, characterLodPackage: bad }), /LOD package build marker/);
  }
});

test('LOD marker injects into game HTML only once and leaves unpackaged HTML untouched', () => {
  const html = '<!doctype html><html><head><title>g</title></head><body></body></html>';
  assert.equal(injectCharacterLodPackageConfig(html, null), html);
  const marker = createCharacterLodPackageBuildMarker();
  const injected = injectCharacterLodPackageConfig(html, marker);
  assert.match(injected, /window\.__AIR_CHARACTER_LOD_PACKAGE__/);
  assert.match(injected, /"activated":false/);
  assert.match(injected, /"artifactRel":"assets\/character\/lod-package"/);
  assert.equal(injectCharacterLodPackageConfig(injected, marker), injected);
  assert.throws(() => injectCharacterLodPackageConfig('no-head', marker), /Game HTML/);
});

test('QA --qa-out is explicit, external, non-overwriting, and omits large donors', () => {
  // Source contract only: importing tools/build.mjs needs esbuild; this worktree
  // may lack node_modules. Production default path string stays `dist`.
  assert.match(buildSource, /const dist = join\(root, 'dist'\)/);
  assert.match(buildSource, /--qa-out/);
  assert.match(buildSource, /export async function buildBoundedQaWebBundle/);
  assert.match(buildSource, /resolveQaBundleOutputRoot/);
  assert.match(buildSource, /refuses preexisting target/);
  assert.match(buildSource, /must be outside the repository worktree/);
  assert.match(buildSource, /requires an absolute path/);
  assert.match(buildSource, /QA_BUNDLE_MISSING_STATIC_DONORS/);
  assert.match(buildSource, /'assets\/'/);
  assert.match(buildSource, /'pkg\/'/);
  assert.match(buildSource, /'vendor\/jolt-physics\/'/);
  assert.match(buildSource, /join\(destination, 'ground'/);
  assert.match(buildSource, /build-info\.json/);
  assert.doesNotMatch(buildSource, /from '\.\/character-lod-cook\.mjs'/);
  assert.doesNotMatch(buildSource, /from '\.\/stage-character-lod-web\.mjs'/);
  assert.match(buildSource, /if \(qaOut\) \{\s*await buildBoundedQaWebBundle/s);
});

test('QA provenance refuses fake revision override; stage-ready build-info omits LOD/landing', () => {
  assert.match(buildSource, /readExactCleanBuildRevision/);
  assert.match(buildSource, /QA bundle refuses AIR_BUILD_REVISION override/);
  assert.match(buildSource, /QA bundle refuses dirty worktree/);
  const info = createBuildInfo({
    ...fixture,
    dirty: false,
    prelude: 'prelude.0123456789.js',
    workers: { planetDetail: 'planet-detail-worker.0123456789.js' },
  });
  assert.equal(info.dirty, false);
  assert.equal(Object.hasOwn(info, 'characterLodPackage'), false);
  assert.equal(Object.hasOwn(info, 'landing'), false);
  assert.ok(info.bundles.prelude && info.bundles.app && info.bundles.character && info.bundles.css);
});
