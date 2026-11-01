import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, lstat, readdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { copyWebRuntimeInput } from '../tools/copy-web-runtime-input.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'air-runtime-copy-'));
  assert.ok(isAbsolute(root));
  assert.equal(dirname(root), resolve(tmpdir()));
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test('missing optional input does not create output; required input fails closed', async () => fixture(async root => {
  const from = join(root, 'absent'), to = join(root, 'dist', 'output');
  assert.equal(await copyWebRuntimeInput(from, to), false);
  await assert.rejects(lstat(join(root, 'dist')), { code: 'ENOENT' });
  await assert.rejects(copyWebRuntimeInput(from, to, { required: true }), /Required runtime input disappeared/);
}));

test('ordinary binary input is copied byte-for-byte as an independent file', async () => fixture(async root => {
  const from = join(root, 'source.bin'), to = join(root, 'dist', 'binary.bin');
  const input = Buffer.from([0, 1, 255, 73, 0, 8]);
  await writeFile(from, input);
  assert.equal(await copyWebRuntimeInput(from, to, { required: true }), true);
  assert.deepEqual(await readFile(to), input);
  assert.equal((await lstat(to)).isSymbolicLink(), false);
  await writeFile(from, 'changed');
  assert.deepEqual(await readFile(to), input);
}));

test('actual directory junction/symlink is materialized and filtering retains logical source paths', async () => fixture(async root => {
  const input = join(root, 'checkout'), shared = join(root, 'shared-assets');
  const linked = join(input, 'assets', 'world', 'pack');
  await mkdir(dirname(linked), { recursive: true });
  await mkdir(join(shared, 'nested'), { recursive: true });
  const payload = Buffer.from('pinned permanent terrain bytes\0\xff', 'latin1');
  await writeFile(join(shared, 'nested', 'tile.bin'), payload);
  await writeFile(join(shared, 'raw-source.tif'), 'must not ship');
  await symlink(shared, linked, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await lstat(linked)).isSymbolicLink(), true);
  const seen = [];
  const output = join(root, 'dist', 'assets');
  await copyWebRuntimeInput(join(input, 'assets'), output, { required: true,
    allowedLinkedDirectories: [linked],
    filter(source) {
      const logical = relative(input, source).replaceAll('\\', '/');
      seen.push(logical);
      assert.ok(logical === 'assets' || logical.startsWith('assets/'), 'filter escaped logical input tree');
      return !logical.endsWith('/raw-source.tif');
    },
  });
  assert.ok(seen.includes('assets/world/pack/nested/tile.bin'));
  const copied = await readFile(join(output, 'world', 'pack', 'nested', 'tile.bin'));
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(copied), sha(payload));
  await assert.rejects(lstat(join(output, 'world', 'pack', 'raw-source.tif')), { code: 'ENOENT' });
  async function checkNoLinks(path) {
    const item = await lstat(path);
    assert.equal(item.isSymbolicLink(), false, path);
    if (item.isDirectory()) for (const name of await readdir(path)) await checkNoLinks(join(path, name));
  }
  await checkNoLinks(output);
  await writeFile(join(shared, 'nested', 'tile.bin'), 'mutated donor');
  assert.deepEqual(await readFile(join(output, 'world', 'pack', 'nested', 'tile.bin')), payload);
}));

test('undeclared external junctions cannot pull private donor files into the release', async () => fixture(async root => {
  const input = join(root, 'checkout'), external = join(root, 'private');
  const link = join(input, 'assets', 'misc', 'private');
  await mkdir(dirname(link), { recursive: true });
  await mkdir(external);
  await writeFile(join(external, '.env'), 'secret fixture');
  await symlink(external, link, process.platform === 'win32' ? 'junction' : 'dir');
  const output = join(root, 'dist', 'assets');
  await assert.rejects(copyWebRuntimeInput(join(input, 'assets'), output, {
    filter: path => includeReleaseAsset(relative(input, path)),
  }), /Undeclared runtime asset link/);
  await assert.rejects(lstat(join(output, 'misc', 'private', '.env')), { code: 'ENOENT' });
}));

test('real release filter excludes raw/unlisted files inside an explicitly declared pack junction', async () => fixture(async root => {
  const input = join(root, 'checkout'), pack = join(root, 'shared-pack');
  const linked = join(input, 'assets', 'world', 'terrain', 'global', 'tiles-60s');
  await mkdir(dirname(linked), { recursive: true });
  await mkdir(join(pack, '0'), { recursive: true });
  await writeFile(join(pack, 'manifest.json'), '{}');
  await writeFile(join(pack, '0', '0.airtile'), 'fixture tile');
  await writeFile(join(pack, '.env'), 'excluded');
  await writeFile(join(pack, 'raw-source.tif'), 'excluded');
  await symlink(pack, linked, process.platform === 'win32' ? 'junction' : 'dir');
  const output = join(root, 'dist', 'assets');
  await copyWebRuntimeInput(join(input, 'assets'), output, {
    allowedLinkedDirectories: [linked], filter: path => includeReleaseAsset(relative(input, path)),
  });
  const copied = join(output, 'world', 'terrain', 'global', 'tiles-60s');
  assert.equal(await readFile(join(copied, '0', '0.airtile'), 'utf8'), 'fixture tile');
  for (const excluded of ['.env', 'raw-source.tif']) await assert.rejects(lstat(join(copied, excluded)), { code: 'ENOENT' });
  assert.equal((await lstat(copied)).isSymbolicLink(), false);
}));

test('filter errors propagate instead of publishing a silently incomplete pack', async () => fixture(async root => {
  const input = join(root, 'source.bin');
  await writeFile(input, 'fixture');
  await assert.rejects(copyWebRuntimeInput(input, join(root, 'dist', 'out'), {
    filter() { throw Error('filter failure fixture'); },
  }), /filter failure fixture/);
}));

test('nested junction cycles are rejected even under a declared pack root', async () => fixture(async root => {
  const pack = join(root, 'shared-pack'), input = join(root, 'checkout');
  const linked = join(input, 'pack');
  await mkdir(pack);
  await mkdir(input);
  await symlink(pack, join(pack, 'cycle'), process.platform === 'win32' ? 'junction' : 'dir');
  await symlink(pack, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(copyWebRuntimeInput(linked, join(root, 'dist', 'pack'), {
    allowedLinkedDirectories: [linked],
  }), /Undeclared runtime asset link/);
}));

test('copy failures and required dangling roots are not treated as optional absence', async () => fixture(async root => {
  const input = join(root, 'source.bin'), invalidParent = join(root, 'not-a-directory');
  await writeFile(input, 'fixture');
  await writeFile(invalidParent, 'fixture');
  await assert.rejects(copyWebRuntimeInput(input, join(invalidParent, 'out')), /EEXIST|ENOTDIR/);
  const dangling = join(root, 'dangling');
  await symlink(join(root, 'missing-target'), dangling, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(copyWebRuntimeInput(dangling, join(root, 'dist'), { required: true }), /Required runtime input disappeared/);
}));

test('the production packager uses the tested copy helper without replacing release filters', async () => {
  const build = await readFile(new URL('../tools/build.mjs', import.meta.url), 'utf8');
  assert.match(build, /import \{ copyWebRuntimeInput \} from '\.\/copy-web-runtime-input\.mjs'/);
  assert.match(build, /return copyWebRuntimeInput\(from, to, \{ required,\s*filter: source => includeReleaseAsset\(relative\(root, source\)\)/);
});
