import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadRegionalSourceHost } from '../tools/helpers/regional-source-root.mjs';

test('explicit GPU source root loads its own helper and pins its clean revision', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-regional-source-'));
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  try {
    await mkdir(join(root, 'tests/helpers'), { recursive: true });
    await writeFile(join(root, 'tests/helpers/ray-transport.mjs'),
      'export const loadRayTransport = async () => ({ selected: true });\n');
    git(['init', '--quiet']); git(['add', '--', 'tests/helpers/ray-transport.mjs']);
    git(['-c', 'user.name=Air test', '-c', 'user.email=air-test@example.invalid', 'commit', '--quiet', '-m', 'fixture']);
    const expected = git(['rev-parse', 'HEAD']);
    const h = await loadRegionalSourceHost(root, expected);
    assert.equal(h.root, await realpath(root));
    assert.deepEqual(await h.loadRayTransport(), { selected: true });
    assert.deepEqual(h.provenance, { revision: git(['rev-parse', 'HEAD']), trackedDirty: false, explicit: true });
    await assert.rejects(loadRegionalSourceHost(root, '0'.repeat(40)), /expected full commit/);
    await assert.rejects(loadRegionalSourceHost(root, ''), /expected full commit/);
    const injected = join(root, 'tests/helpers/ray-extra.mjs');
    await writeFile(injected, 'export const injected = true;\n');
    await assert.rejects(loadRegionalSourceHost(root, expected), /Untracked or ignored/);
    await writeFile(join(root, '.git/info/exclude'), 'tests/helpers/ray-extra.mjs\n');
    await assert.rejects(loadRegionalSourceHost(root, expected), /Untracked or ignored/);
    await rm(injected);
    await writeFile(join(root, 'tests/helpers/ray-transport.mjs'), 'export const loadRayTransport = null;\n');
    await assert.rejects(loadRegionalSourceHost(root, expected), /tracked-clean/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('missing explicit source root cannot silently fall back to research sources', async () => {
  await assert.rejects(loadRegionalSourceHost(join(tmpdir(), 'air-regional-missing-' + process.pid)));
});
