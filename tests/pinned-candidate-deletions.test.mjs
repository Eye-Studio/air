import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {syncBuiltinESMExports} from 'node:module';
import {basename, dirname, join, resolve} from 'node:path';
import {preparePinnedCandidate} from '../tools/prepare-pinned-candidate.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'air-pinned-deletions-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('air-pinned-deletions-'));
    rmSync(root, {recursive: true, force: true});
  });
  const git = args => execFileSync('git', ['-C', root, ...args], {encoding: 'utf8'}).trim();
  git(['init', '-q']);
  git(['config', 'core.autocrlf', 'false']);
  mkdirSync(join(root, 'legacy'));
  writeFileSync(join(root, 'legacy/removed.txt'), 'legacy base\n');
  writeFileSync(join(root, 'legacy/second.txt'), 'second base\n');
  writeFileSync(join(root, 'keep.txt'), 'untouched base\n');
  writeFileSync(join(root, 'change.txt'), 'old\n');
  git(['add', '.']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base']);
  const base = git(['rev-parse', 'HEAD']);
  rmSync(join(root, 'legacy/removed.txt'));
  rmSync(join(root, 'legacy/second.txt'));
  writeFileSync(join(root, 'keep.txt'), 'staged local\n');
  git(['add', 'keep.txt']);
  writeFileSync(join(root, 'keep.txt'), 'unstaged local\n');
  writeFileSync(join(root, 'change.txt'), 'new\r\n');
  writeFileSync(join(root, 'untracked.txt'), 'untracked local\n');
  const bytes = readFileSync(join(root, 'change.txt'));
  const manifest = {schema: 1, base, files: [
    {source: root, path: 'change.txt', bytes: bytes.length, sha256: hash(bytes)},
  ], deletions: ['legacy/removed.txt', 'legacy/second.txt']};
  let sequence = 0;
  const run = (value = manifest) => preparePinnedCandidate({
    root, manifest: value, output: join(root, `.air-agents/candidate-${sequence++}`),
  });
  const snapshot = () => ({
    head: git(['rev-parse', 'HEAD']),
    index: readFileSync(join(root, '.git/index')),
    files: ['keep.txt', 'change.txt', 'untracked.txt'].map(path => readFileSync(join(root, path))),
  });
  const assertPreserved = before => assert.deepEqual(snapshot(), before);
  return {root, git, manifest, run, snapshot, assertPreserved};
}

test('explicit deletions remove only private candidate entries and preserve primary state', t => {
  const {root, git, manifest, run, snapshot, assertPreserved} = fixture(t);
  const before = snapshot();
  const result = run();
  assert.deepEqual(result.deletions, manifest.deletions);
  assert.deepEqual(result.files, manifest.files);
  assert.equal(result.base, manifest.base);
  assert.equal(result.primaryHead, before.head);
  assert.equal(result.primaryIndexSha256, hash(before.index));
  assert.equal(result.acceptance, 'unverified');
  assert.deepEqual(result.changed.sort(), ['change.txt', ...manifest.deletions].sort());
  assert.deepEqual(git(['ls-tree', '-r', '--name-only', result.tree]).split('\n'), ['change.txt', 'keep.txt']);
  assert.equal(result.verifiedTreeFiles, 2);
  assert.equal(readFileSync(join(result.source, 'keep.txt'), 'utf8'), 'untouched base\n');
  assert.equal(readFileSync(join(result.source, 'change.txt'), 'utf8'), 'new\r\n');
  assert.equal(existsSync(join(result.source, 'untracked.txt')), false);
  for (const path of manifest.deletions) {
    assert.throws(() => lstatSync(join(result.source, path)), {code: 'ENOENT'});
    assert.throws(() => lstatSync(join(root, path)), {code: 'ENOENT'});
    assert.equal(git(['show', `${manifest.base}:${path}`]), path.endsWith('second.txt') ? 'second base' : 'legacy base');
    assert.ok(git(['ls-files', '--', path]), 'original index must retain deleted working-tree file');
  }
  const saved = JSON.parse(readFileSync(join(dirname(result.source), 'candidate.json'), 'utf8'));
  assert.deepEqual(saved.deletions, manifest.deletions);
  assertPreserved(before);
});

test('omitted deletions default to [] and retain removed primary files from base', t => {
  const {manifest, run, snapshot, assertPreserved} = fixture(t);
  const before = snapshot();
  const {deletions, ...legacyManifest} = manifest;
  const result = run(legacyManifest);
  assert.deepEqual(result.deletions, []);
  assert.deepEqual(result.changed, ['change.txt']);
  assert.equal(readFileSync(join(result.source, deletions[0]), 'utf8'), 'legacy base\n');
  assert.equal(readFileSync(join(result.source, deletions[1]), 'utf8'), 'second base\n');
  assert.deepEqual(JSON.parse(readFileSync(join(dirname(result.source), 'candidate.json'), 'utf8')).deletions, []);
  assertPreserved(before);
});

test('overlay preserves executable base mode and changed bytes without touching primary state', t => {
  const {root, git, manifest, run, snapshot, assertPreserved} = fixture(t);
  const pinnedBytes = readFileSync(join(root, 'change.txt'));
  writeFileSync(join(root, 'change.txt'), 'old\n');
  git(['update-index', '--chmod=+x', 'change.txt']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'executable base']);
  writeFileSync(join(root, 'change.txt'), pinnedBytes);
  const base = git(['rev-parse', 'HEAD']);
  const baseEntry = git(['ls-tree', base, '--', 'change.txt']);
  assert.match(baseEntry, /^100755 blob /);
  assert.equal(git(['show', `${base}:change.txt`]), 'old');
  const before = snapshot();
  try {
    const result = run({...manifest, base});
    const candidateEntry = git(['ls-tree', result.tree, '--', 'change.txt']);
    assert.match(candidateEntry, /^100755 blob /);
    assert.notEqual(candidateEntry, baseEntry, 'overlay must replace the blob, not just retain executable base');
    assert.equal(git(['show', `${result.tree}:change.txt`]), 'new');
    assert.deepEqual(readFileSync(join(result.source, 'change.txt')), readFileSync(join(root, 'change.txt')));
    assert.equal(git(['ls-tree', base, '--', 'change.txt']), baseEntry);
  } finally {
    assertPreserved(before);
  }
});

test('rejects duplicate deletions and case-insensitive overlap with pinned files', t => {
  const {manifest, run, snapshot, assertPreserved} = fixture(t);
  const before = snapshot();
  for (const deletions of [
    ['legacy/removed.txt', 'legacy/removed.txt'],
    ['legacy/removed.txt', 'LEGACY/REMOVED.TXT'],
    ['change.txt'], ['CHANGE.TXT'],
  ]) {
    assert.throws(() => run({...manifest, deletions}), /Invalid pinned deletion/);
    assertPreserved(before);
  }
});

test('rejects unsafe deletion paths and malformed deletion inventories', t => {
  const {manifest, run, snapshot, assertPreserved} = fixture(t);
  const before = snapshot();
  for (const path of [
    '../escape', '/absolute', 'C:/outside', 'a\\b', './keep.txt', 'a/../keep.txt',
    'a//b', 'a/', '', '.git/config', '.AIR-AGENTS/x', 'node_modules/x',
    'native/target/x', 'a\tb', 'a\0b', 42, null,
  ]) {
    assert.throws(() => run({...manifest, deletions: [path]}), /Invalid pinned deletion/);
    assertPreserved(before);
  }
  for (const deletions of ['legacy/removed.txt', {}, 1]) {
    assert.throws(() => run({...manifest, deletions}), /Invalid pinned deletions/);
    assertPreserved(before);
  }
  for (const files of [undefined, []]) {
    assert.throws(() => run({...manifest, files}), /Pinned base\/files required/);
    assertPreserved(before);
  }
});

test('requires an exact file in manifest.base, not a directory or HEAD-only file', t => {
  const {root, git, manifest, run, snapshot, assertPreserved} = fixture(t);
  writeFileSync(join(root, 'later.txt'), 'later commit\n');
  git(['add', 'later.txt']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'later']);
  rmSync(join(root, 'later.txt'));
  const before = snapshot();
  for (const path of ['missing.txt', 'legacy', 'LEGACY/REMOVED.TXT', 'later.txt']) {
    assert.throws(() => run({...manifest, deletions: [path]}), /Deletion is not an exact base file/);
    assertPreserved(before);
  }
});

test('rejects existing primary file, directory and dangling link without deleting them', t => {
  const {root, manifest, run, snapshot, assertPreserved} = fixture(t);
  const path = join(root, manifest.deletions[0]);
  const before = snapshot();
  writeFileSync(path, 'restored primary\n');
  assert.throws(() => run(), /Deletion source still exists/);
  assert.equal(readFileSync(path, 'utf8'), 'restored primary\n');
  assertPreserved(before);
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => run(), /Deletion source still exists/);
  assert.ok(lstatSync(path).isDirectory());
  assertPreserved(before);
  rmSync(path, {recursive: true});
  symlinkSync(join(root, 'missing-target'), path, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(existsSync(path), false);
  assert.throws(() => run(), /Deletion source still exists/);
  assert.ok(lstatSync(path).isSymbolicLink());
  assertPreserved(before);
});

test('rejects a base gitlink because a submodule entry is not a file', t => {
  const {git, manifest, run, snapshot, assertPreserved} = fixture(t);
  git(['update-index', '--add', '--cacheinfo', `160000,${manifest.base},module`]);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'gitlink base']);
  const base = git(['rev-parse', 'HEAD']);
  assert.match(git(['ls-tree', base, '--', 'module']), /^160000 commit /);
  const before = snapshot();
  try {
    assert.throws(() => run({...manifest, base, deletions: ['module']}), /Deletion is not an exact base file/);
  } finally {
    assertPreserved(before);
  }
});

test('does not treat a non-ENOENT lstat failure as an absent deletion source', t => {
  const {root, manifest, run, snapshot, assertPreserved} = fixture(t);
  const before = snapshot();
  const original = fs.lstatSync;
  const deletion = resolve(root, manifest.deletions[0]);
  // Windows maps some parent-file lookups to ENOENT; inject portable failures.
  for (const code of ['EACCES', 'ENOTDIR']) {
    const failure = Object.assign(new Error(`injected ${code}`), {code});
    const mocked = t.mock.method(fs, 'lstatSync', (path, ...args) => {
      if (resolve(path) === deletion) throw failure;
      return original(path, ...args);
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => run(), error => error === failure);
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
  }
  assertPreserved(before);
});
