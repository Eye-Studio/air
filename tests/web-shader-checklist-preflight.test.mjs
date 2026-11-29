// Bounded exact-source QA guard for web shader checklist (loopback GET vs git blobs).
// Not tests/web-shader-checklist-layout-qa.html (Chromium CSS); not WebGPU or build acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WEB_SHADER_CHECKLIST_SOURCE_PATHS,
  committedBlobMatch,
  normalizeCrlfToLf,
  parseLoopbackShaderChecklistOrigin,
  verifyWebShaderChecklistPreflight,
} from '../tools/web-shader-checklist-preflight.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();

test('allowlist is exactly four shader-checklist host sources', () => {
  assert.deepEqual([...WEB_SHADER_CHECKLIST_SOURCE_PATHS], [
    'env/browser/app.js',
    'env/browser/modules.mjs',
    'env/browser/progressive-core-status.mjs',
    'styles.css',
  ]);
});

test('loopback origin rejects external hosts and malformed addresses', () => {
  assert.throws(() => parseLoopbackShaderChecklistOrigin('https://airengine.tech/'), /loopback/);
  assert.throws(() => parseLoopbackShaderChecklistOrigin('http://localhost.evil/'), /loopback/);
  assert.throws(() => parseLoopbackShaderChecklistOrigin('http://127.0.0.1:1/?q=1'), /query/);
  for (const href of ['http://127.0.0.1:4311/', 'http://localhost:4202/', 'https://[::1]:9/']) {
    assert.equal(parseLoopbackShaderChecklistOrigin(href).href, href.replace(/\/?$/, '/'));
  }
});

test('EOL-only: CRLF served bytes match committed LF git blob after normalization', async () => {
  const path = 'env/browser/progressive-core-status.mjs';
  const gitBlob = execFileSync('git', ['show', `${revision}:${path}`], { cwd: root, maxBuffer: 8 * 1024 * 1024 });
  const crlf = Buffer.from(gitBlob.toString('latin1').replace(/\n/g, '\r\n'), 'latin1');
  assert.equal(committedBlobMatch(crlf, gitBlob), 'crlf-normalized');
  assert.notEqual(committedBlobMatch(crlf, gitBlob), 'raw');
  const blobFor = repoPath => execFileSync('git', ['show', `${revision}:${repoPath}`], {
    cwd: root, maxBuffer: 8 * 1024 * 1024,
  });
  const files = new Map(WEB_SHADER_CHECKLIST_SOURCE_PATHS.map(repoPath => [
    `/${repoPath}`, repoPath === path ? crlf : blobFor(repoPath),
  ]));
  const fetcher = async url => new Response(files.get(url.pathname), { status: 200 });
  const result = await verifyWebShaderChecklistPreflight('http://127.0.0.1:9/', revision, {
    fetcher, readBlob: (rev, repoPath) => blobFor(repoPath),
  });
  const row = result.assets.find(a => a.path === path);
  assert.equal(row.match, 'crlf-normalized');
  assert.equal(Buffer.compare(normalizeCrlfToLf(crlf), gitBlob), 0);
});

test('stale-200: HTTP 200 with wrong bytes fails before claiming source fidelity', async () => {
  const gitBlob = Buffer.from('committed bytes', 'utf8');
  const files = new Map(WEB_SHADER_CHECKLIST_SOURCE_PATHS.map(p => [`/${p}`, Buffer.from('stale served', 'utf8')]));
  const fetcher = async url => new Response(files.get(url.pathname), { status: 200 });
  const readBlob = () => gitBlob;
  await assert.rejects(
    verifyWebShaderChecklistPreflight('http://127.0.0.1:9/', revision, { fetcher, readBlob }),
    /served bytes do not match/,
  );
});

test('non-200 responses fail closed', async () => {
  const gitBlob = Buffer.from('x', 'utf8');
  const fetcher = async () => new Response('missing', { status: 404 });
  await assert.rejects(
    verifyWebShaderChecklistPreflight('http://127.0.0.1:9/', 'b'.repeat(40), {
      fetcher, readBlob: () => gitBlob,
    }),
    /HTTP 404/,
  );
});