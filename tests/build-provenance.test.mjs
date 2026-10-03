import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBuildInfo, readBuildRevision } from '../tools/build-info.mjs';

const fixture = {
  revision: 'a'.repeat(40), dirty: true, builtAt: '2026-10-03T12:00:00.000Z',
  app: 'app.0123456789.js', character: 'character.0123456789.js', css: 'styles.0123456789.css',
};

test('build manifest distinguishes dirty local builds and immutable bundle identities', () => {
  const info = createBuildInfo(fixture);
  assert.equal(info.dirty, true);
  assert.equal(info.revision, fixture.revision);
  assert.equal(info.bundles.app, fixture.app);
  for (const patch of [{ revision: 'unknown' }, { dirty: 'false' }, { builtAt: 'bad' }, { app: 'app.js' }]) {
    assert.throws(() => createBuildInfo({ ...fixture, ...patch }));
  }
});

test('Docker provenance works without a Git checkout', () => {
  assert.deepEqual(readBuildRevision('/does-not-exist', { AIR_BUILD_REVISION: fixture.revision }), {
    revision: fixture.revision, dirty: false,
  });
});

test('deployment passes and checks the exact build revision before success notification', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /--build-arg AIR_BUILD_REVISION=\$\{\{ github.sha \}\}/);
  const verification = workflow.indexOf("grep -F '\"revision\":");
  assert.ok(verification > 0);
  assert.ok(verification < workflow.indexOf('- name: Notify Telegram (deployed)'));
});

test('only content-hashed bundles have immutable caching', () => {
  const config = readFileSync(new URL('../deploy/nginx.conf', import.meta.url), 'utf8');
  assert.equal((config.match(/max-age=31536000/g) || []).length, 1);
  assert.match(config, /location = \/build-info\.json \{\s+add_header Cache-Control "no-store"/);
  assert.ok(config.includes('\\.[0-9a-f]{10}\\.(?:js|css)$'));
});
