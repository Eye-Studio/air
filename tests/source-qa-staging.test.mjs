import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  BORROWED_ASSETS, sha256, validatePrefix, validatePaths, verifyAssetBytes,
  verifyFilenameHash, validateProvenance, stagingHtml, parseArgs, prepareOrdinarySourceQa,
} from '../tools/prepare-ordinary-source-qa.mjs';

test('prefix admission requires a safe absolute directory URL', () => {
  assert.equal(validatePrefix('/tests/ordinary-earth-profile-20261103/'), '/tests/ordinary-earth-profile-20261103/');
  for (const value of ['/', '', 'tests/a/', '//host/a/', '/tests/../a/', '/tests/%2e/', '/tests/a?qa=x/', '/tests/a#b/', '/tests/a\\b/', '/tests/a"/']) {
    assert.throws(() => validatePrefix(value));
  }
});

test('directory admission protects source/runtime roots without forbidding a nested QA target', () => {
  const root = resolve('source');
  const runtime = join(root, 'dist');
  assert.deepEqual(validatePaths(join(runtime, 'tests', 'qa'), runtime, root), {
    staging: join(runtime, 'tests', 'qa'), runtime,
  });
  for (const staging of [root, runtime, resolve(root, '..')]) assert.throws(() => validatePaths(staging, runtime, root));
  assert.throws(() => validatePaths('relative', runtime, root));
  assert.throws(() => validatePaths(join(runtime, 'qa'), 'relative', root));
});

test('hash admission checks bytes, filename prefix, and the exact borrowed allowlist', () => {
  const bytes = Buffer.from('fixture');
  const name = `character.${sha256(bytes).slice(0, 10)}.js`;
  assert.deepEqual(verifyFilenameHash(name, bytes), { file: name, sha256: sha256(bytes), bytes: bytes.length });
  assert.throws(() => verifyFilenameHash(name, Buffer.from('changed')), /mismatch/);
  assert.throws(() => verifyFilenameHash('../' + name, bytes));
  assert.throws(() => verifyAssetBytes(name, bytes), /Unapproved/);
  assert.throws(() => verifyAssetBytes(BORROWED_ASSETS.character, bytes), /mismatch/);
  assert.throws(() => verifyAssetBytes(BORROWED_ASSETS.css, Buffer.alloc(0)), /mismatch/);
});

test('HTML keeps the menu/settings and uses production asset base plus absolute QA bundle paths', () => {
  const html = '<html><head><link rel="stylesheet" href="styles.css" /></head><body><div id="sceneMenu">menu</div><input id="targetFps" value="60"><script src="env/browser/app.js"></script><script>old()</script></body></html>';
  const out = stagingHtml(html, { prefix: '/tests/qa/', appName: 'app.0123456789.js' });
  assert.match(out, /<base href="\/" \/>/);
  assert.match(out, /id="sceneMenu">menu/);
  assert.match(out, /id="targetFps" value="60"/);
  assert.match(out, /src="\/tests\/qa\/app\.0123456789\.js" defer/);
  assert.match(out, /src="\/tests\/qa\/character\.ad414e9e11\.js"/);
  assert.match(out, /href="\/tests\/qa\/styles\.be87a848e6\.css"/);
  assert.equal((out.match(/<script\b/g) || []).length, 2);
  assert.doesNotMatch(out, /old\(\)|precisionQA|sessionStorage|localStorage|scene=|\?qa=/);
  assert.throws(() => stagingHtml(html.replace('<head>', '<head><base href="/other/">'), { prefix: '/tests/qa/', appName: 'app.0123456789.js' }));
  assert.throws(() => stagingHtml(html, { prefix: '/tests/qa/', appName: '../app.js' }));
});

test('CLI requires explicit caller provenance and rejects ambiguous options', () => {
  const args = ['--staging-dir', resolve('stage'), '--url-prefix', '/tests/qa/', '--runtime-dir', resolve('dist'), '--source-revision', 'a'.repeat(40), '--source-dirty', 'true'];
  assert.equal(parseArgs(args).sourceDirty, true);
  assert.equal(parseArgs([...args.slice(0, -1), 'false']).sourceDirty, false);
  assert.throws(() => parseArgs([]));
  assert.throws(() => parseArgs([...args, '--source-dirty', 'false']));
  assert.throws(() => parseArgs([...args, '--cook', 'true']));
  assert.throws(() => parseArgs([...args.slice(0, -1), 'yes']));
  assert.throws(() => validateProvenance('f5e098d3', true));
  assert.throws(() => validateProvenance('a'.repeat(40), 'false'));
  assert.equal(validateProvenance('a'.repeat(40), false).dirty, false);
});

test('nonempty staging fails before bundling and preserves existing content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'air-source-qa-'));
  try {
    await writeFile(join(dir, 'sentinel'), 'keep');
    await assert.rejects(prepareOrdinarySourceQa({ stagingDir: dir, runtimeDir: tmpdir(), urlPrefix: '/tests/qa/', sourceRevision: 'a'.repeat(40), sourceDirty: true }), /must be empty/);
    assert.equal(await readFile(join(dir, 'sentinel'), 'utf8'), 'keep');
    assert.deepEqual(await readdir(dir), ['sentinel']);
  } finally {
    await rm(join(dir, 'sentinel'), { force: true });
    await rmdir(dir);
  }
});

test('import is side-effect free even when argv names an unrelated executable', () => {
  const moduleUrl = new URL('../tools/prepare-ordinary-source-qa.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `process.argv[1] = 'unrelated.mjs'; await import(${JSON.stringify(moduleUrl)}); console.log('import-only');`], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'import-only');
});
