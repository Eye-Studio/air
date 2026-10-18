import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {preparePinnedCandidate} from '../tools/prepare-pinned-candidate.mjs';

const hash = b => createHash('sha256').update(b).digest('hex');
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'air-pinned-git-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('air-pinned-git-'));
    rmSync(root, {recursive: true, force: true});
  });
  const git = args => execFileSync('git', ['-C', root, ...args], {encoding: 'utf8'}).trim();
  git(['init', '-q']);
  writeFileSync(join(root, 'keep.txt'), 'remote base\n');
  writeFileSync(join(root, 'change.txt'), 'old\n');
  git(['add', '.']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base']);
  const base = git(['rev-parse', 'HEAD']);
  writeFileSync(join(root, 'keep.txt'), 'dirty staged local\n'); git(['add', 'keep.txt']);
  writeFileSync(join(root, 'change.txt'), 'new\r\n');
  const bytes = readFileSync(join(root, 'change.txt'));
  const file = {source: root, path: 'change.txt', bytes: bytes.length, sha256: hash(bytes)};
  return {root, git, manifest: {schema: 1, base, files: [file]}};
}
test('pinned candidate preserves staged dirt and exports exact raw overlay on base', t => {
  const {root, git, manifest} = fixture(t);
  const index = readFileSync(join(root, '.git/index'));
  const result = preparePinnedCandidate({root, manifest, output: join(root, '.air-agents/candidate')});
  assert.equal(result.acceptance, 'unverified');
  assert.deepEqual(result.changed, ['change.txt']);
  assert.equal(readFileSync(join(result.source, 'keep.txt'), 'utf8'), 'remote base\n');
  assert.equal(readFileSync(join(result.source, 'change.txt'), 'utf8'), 'new\r\n');
  assert.equal(readFileSync(join(root, 'keep.txt'), 'utf8'), 'dirty staged local\n');
  assert.deepEqual(readFileSync(join(root, '.git/index')), index);
  assert.equal(git(['rev-parse', 'HEAD']), manifest.base);
  assert.throws(() => preparePinnedCandidate({root, manifest, output: join(root, '.air-agents/candidate')}), /already exists/);
});
test('rejects stale bytes, duplicate/case-alias paths, unsafe paths and noncommit base', t => {
  const {root, manifest} = fixture(t);
  let n = 0;
  const run = m => preparePinnedCandidate({root, manifest: m, output: join(root, `.air-agents/c${n++}`)});
  assert.throws(() => run({...manifest, files: [{...manifest.files[0], sha256: '0'.repeat(64)}]}), /changed/);
  assert.throws(() => run({...manifest, files: [...manifest.files, {...manifest.files[0], path: 'CHANGE.txt'}]}), /Invalid pinned/);
  for (const path of ['../escape', 'native/target/x', '.git/config', 'C:/outside', 'x\ty', 'a\\b']) {
    assert.throws(() => run({...manifest, files: [{...manifest.files[0], path}]}), /Invalid pinned/);
  }
  assert.throws(() => run({...manifest, base: 'main'}), /Pinned base/);
  assert.throws(() => preparePinnedCandidate({root, manifest, output: join(root, 'wrong')}), /fresh child/);
});
test('rejects source junction escape before constructing a candidate', t => {
  const {root, manifest} = fixture(t);
  const external = join(root, 'external'); mkdirSync(external);
  writeFileSync(join(external, 'change.txt'), 'new\r\n');
  const source = join(root, 'source'); mkdirSync(source);
  symlinkSync(external, join(source, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const output = join(root, '.air-agents/rejected');
  assert.throws(() => preparePinnedCandidate({root, output, manifest: {...manifest,
    files: [{...manifest.files[0], source, path: 'link/change.txt'}]}}), /contained/);
  assert.equal(existsSync(output), false);
});
