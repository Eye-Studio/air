import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = fileURLToPath(new URL('../tools/stage-built-scene-candidate.mjs', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'air-private-stage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const input = join(root, 'input'), host = join(root, 'host');
  const manifest = { revision: 'fixture', dirty: true, uiAssets: {}, bundles: {} };
  for (const directory of [input, host]) {
    await mkdir(join(directory, 'ground'), { recursive: true });
    for (const file of ['pkg/physics_wasm.js', 'pkg/physics_wasm_bg.wasm', 'vendor/jolt-physics/dist/jolt-physics.wasm-compat.js']) {
      await mkdir(join(directory, file, '..'), { recursive: true });
      await writeFile(join(directory, file), `fixture:${file}`);
    }
    await writeFile(join(directory, 'index.html'), 'ordinary landing');
    await writeFile(join(directory, 'ground/index.html'), '<head>\n  <base href="/" /></head>');
  }
  for (const [kind, extension] of [['app', 'js'], ['character', 'js'], ['styles', 'css']]) {
    const bytes = `fixture:${kind}`, file = `${kind}.${sha(bytes).slice(0, 10)}.${extension}`;
    manifest.bundles[kind] = file; await writeFile(join(input, file), bytes);
  }
  for (const directory of [input, host]) await writeFile(join(directory, 'build-info.json'), JSON.stringify(manifest));
  const run = (name = 'candidate') => spawnSync(process.execPath, [tool, input, host, name], { encoding: 'utf8', timeout: 10000 });
  return { root, input, host, manifest, run };
}

test('private scene staging preserves ordinary entrypoints, manifest and runtime bytes', async t => {
  const f = await fixture(t), files = ['index.html', 'ground/index.html', 'build-info.json', 'pkg/physics_wasm_bg.wasm'];
  const before = await Promise.all(files.map(file => readFile(join(f.host, file))));
  const first = f.run(); assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).ordinaryEntrypointUnchanged, true);
  for (const [index, file] of files.entries()) assert.deepEqual(await readFile(join(f.host, file)), before[index]);
  assert.deepEqual(await readFile(join(f.host, 'tests/candidate/index.html')), await readFile(join(f.input, 'ground/index.html')));
  for (const file of Object.values(f.manifest.bundles)) assert.deepEqual(await readFile(join(f.host, file)), await readFile(join(f.input, file)));
  assert.notEqual(f.run().status, 0, 'Never overwrite an existing candidate');
  assert.equal(f.run('second-candidate').status, 0, 'Identical existing content-addressed bundles can be reused');
});

test('mismatched shared runtime, forged bundle hashes and traversal names fail closed', async t => {
  const f = await fixture(t);
  assert.notEqual(f.run('../escape').status, 0);
  await writeFile(join(f.host, 'pkg/physics_wasm.js'), 'different runtime');
  assert.notEqual(f.run().status, 0);
  await assert.rejects(access(join(f.host, 'tests/candidate')));
  await writeFile(join(f.host, 'pkg/physics_wasm.js'), await readFile(join(f.input, 'pkg/physics_wasm.js')));
  await writeFile(join(f.input, f.manifest.bundles.app), 'forged bytes');
  assert.notEqual(f.run().status, 0);
  await assert.rejects(access(join(f.host, 'tests/candidate')));
});
