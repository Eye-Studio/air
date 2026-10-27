import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('production sidecar contains the recursive point/imagery runtime and worker import closure', () => {
  const copied = new Set();
  for (const line of read('Dockerfile.world-data').split(/\r?\n/)) {
    if (!line.startsWith('COPY ')) continue;
    const entries = line.slice(5).trim().split(/\s+/), destination = entries.pop().replace(/^\.\//, '');
    for (const source of entries) copied.add(destination.endsWith('/')
      ? posix.join(destination, posix.basename(source)) : destination);
  }
  const dependencies = JSON.parse(read('deploy/world-data/package.json')).dependencies;
  const seen = new Set(), pending = ['tools/world-data-server.mjs'];
  while (pending.length) {
    const file = pending.pop(); if (seen.has(file)) continue; seen.add(file);
    assert.ok(copied.has(file), `Production image missing ${file}`);
    const imports = read(file).matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|new\s+URL\(\s*['"]([^'"]+)['"]/g);
    for (const match of imports) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier.startsWith('node:')) continue;
      if (specifier.startsWith('.')) {
        if (/\.[mc]?js$/.test(specifier)) pending.push(posix.normalize(posix.join(posix.dirname(file), specifier)));
      } else if (!match[3]) {
        const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
        assert.ok(dependencies[name], `Missing production package ${name} used by ${file}`);
      }
    }
  }
  for (const required of ['tools/point-relief-worker.mjs', 'tools/prepare-point-relief-region.mjs',
    'engine/terrain/point-height-field.mjs', 'tools/world-detail-cook-worker.mjs']) {
    assert.ok(seen.has(required), `Closure failed to reach ${required}`);
  }
});

test('point proxy route precedes static extensions and normal deploy verifies the public data gate', () => {
  const nginx = read('deploy/nginx.conf');
  const point = nginx.indexOf('terrain-detail/copernicus-point-v1');
  assert.ok(point > 0 && point < nginx.indexOf('location ~* \\.(?:js'));
  const workflow = read('.github/workflows/deploy.yml');
  const verify = workflow.indexOf('node tools/verify-point-relief-release.mjs');
  assert.ok(verify > 0 && workflow.slice(verify, verify + 130).includes('--prepare'));
  assert.ok(verify < workflow.indexOf('- name: Notify Telegram (deployed)'));
});
