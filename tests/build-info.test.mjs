import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARACTER_LOD_PACKAGE_ARTIFACT_REL,
  createBuildInfo,
  createCharacterLodPackageBuildMarker,
  injectCharacterLodPackageConfig,
  validateCharacterLodPackageBuildMarker,
} from '../tools/build-info.mjs';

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
