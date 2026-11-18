import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuildInfo } from '../tools/build-info.mjs';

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
