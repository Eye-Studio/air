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

test('public HTTPS bundle verification gates the successful deployment notification', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const start = workflow.indexOf('- name: Verify public HTTPS release');
  const success = workflow.indexOf('- name: Notify Telegram (deployed)');
  assert.ok(start > workflow.indexOf('- name: Deploy via SSH'));
  assert.ok(start < success);
  const gate = workflow.slice(start, success);
  assert.match(gate, /EXPECTED_REVISION: \$\{\{ needs\.build-push\.outputs\.tag \}\}/);
  assert.ok(gate.includes('node tools/verify-web-release.mjs "https://${PUBLIC_DOMAIN}/" "$EXPECTED_REVISION"'));
  assert.ok(gate.includes('exit 1'));
  assert.doesNotMatch(gate, /continue-on-error|NODE_TLS_REJECT_UNAUTHORIZED|\|\| true/);
  assert.ok(workflow.indexOf('npm ci --ignore-scripts') < start);
});

test('automatic deployment covers every local Docker input, not docs/native-only pushes', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const pathBlock = workflow.split('    paths:\n')[1]?.split('  workflow_dispatch:')[0];
  assert.ok(pathBlock, 'push must filter production build inputs');
  const patterns = [...pathBlock.matchAll(/^\s+- '([^']+)'/gm)].map(match => match[1]);
  const matches = (path, pattern) => pattern.endsWith('/**')
    ? path === pattern.slice(0, -3) || path.startsWith(pattern.slice(0, -2))
    : path === pattern;
  const triggers = path => patterns.reduce((included, pattern) => pattern.startsWith('!')
    ? (matches(path, pattern.slice(1)) ? false : included)
    : included || matches(path, pattern), false);
  const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  for (const line of docker.split(/\r?\n/)) {
    if (!line.startsWith('COPY ') || line.startsWith('COPY --from=')) continue;
    for (const source of line.split(/\s+/).slice(1, -1)) {
      assert.ok(triggers(source), `Docker input ${source} must trigger deployment`);
    }
  }
  for (const path of ['.dockerignore', 'deploy/nginx.conf', '.github/workflows/deploy.yml',
    'engine/game/lake-scene.js', 'shaders/compute/liquid-geometric-field.wgsl']) {
    assert.ok(triggers(path), path);
  }
  for (const path of ['docs/agent-status.md', 'skills/air-water/SKILL.md',
    'tests/water-geometric-indexed.test.mjs', 'native/src/main.rs',
    'native/tools/liquid-geometric-probe.mjs', 'tools/agent-requests/job.json']) {
    assert.equal(triggers(path), false, path);
  }
});
