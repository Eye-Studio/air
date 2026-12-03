import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { access, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  validateRequest, assertDelegationContext, changedFiles, cursorPermissions, baseline, pruneSnapshotFiles,
  isEvidencePath, snapshotIncludesPath, dirtyPaths, assertCleanExcludedSnapshotPaths,
  materializeSnapshotWorktree, SNAPSHOT_SPARSE_PATTERNS,
} from '../tools/air-agents.mjs';

test('snapshot removes HEAD files absent from a nested source index', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'air-snapshot-'));
  const git = (...args) => promisify(execFile)('git', ['-C', cwd, ...args]);
  try {
    await git('init');
    await writeFile(path.join(cwd, 'kept.txt'), 'keep');
    await writeFile(path.join(cwd, 'removed.txt'), 'old HEAD');
    await git('add', '-A');
    const before = await baseline(cwd);
    delete before['removed.txt'];
    await pruneSnapshotFiles(cwd, before);
    assert.deepEqual(await baseline(cwd), before);
  } finally {
    assert.ok(path.resolve(cwd).startsWith(path.resolve(tmpdir()) + path.sep));
    assert.ok(path.basename(cwd).startsWith('air-snapshot-'));
    await rm(cwd, { recursive: true, force: true });
  }
});

test('snapshot retains copied ignored source-index files and detects mutations', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'air-snapshot-'));
  const git = (...args) => promisify(execFile)('git', ['-C', cwd, ...args]);
  try {
    await git('init');
    await writeFile(path.join(cwd, '.gitignore'), 'copied.bin\n');
    await writeFile(path.join(cwd, 'copied.bin'), 'source content');
    const before = await baseline(cwd, ['copied.bin']);
    assert.ok(before['copied.bin']);
    assert.equal((await baseline(cwd))['copied.bin'], undefined);
    await git('add', '-A');
    await git('add', '-f', '--', 'copied.bin');
    assert.deepEqual(await baseline(cwd), before);
    await writeFile(path.join(cwd, 'copied.bin'), 'changed content');
    assert.deepEqual(changedFiles(before, await baseline(cwd)), ['copied.bin']);
  } finally {
    const root = path.resolve(tmpdir()) + path.sep;
    assert.ok(path.resolve(cwd).startsWith(root));
    assert.ok(path.basename(cwd).startsWith('air-snapshot-'));
    await rm(cwd, { recursive: true, force: true });
  }
});

test('worker permissions permit tests without broad approval bypass', () => {
  const config = cursorPermissions({ allowedFiles: ['shaders/example.js'] }, {
    permissions: { allow: ['Shell(ls)'], deny: ['Shell(cargo)'] },
  });
  assert.ok(config.permissions.allow.includes('Shell(node)'));
  assert.ok(config.permissions.allow.includes('Write(shaders/example.js)'));
  assert.ok(config.permissions.deny.includes('Shell(cargo)'));
  assert.ok(config.permissions.deny.includes('Write(.cursor/cli.json)'));
  assert.ok(!config.permissions.allow.includes('Write(**)'));
});

const request = { key: 'sample-review', role: 'air_validator', task: 'Review the presentation pipeline.' };

test('explicit delegation context rejects wrong worktree and changed HEAD before execution', async () => {
  const a=await mkdtemp(path.join(tmpdir(),'air-context-'));
  const b=await mkdtemp(path.join(tmpdir(),'air-context-'));
  const head='a'.repeat(40);
  let reads=0;
  const readHead=async()=>{reads++;return head;};
  try {
    const guarded=validateRequest({...request,expectedRoot:a,expectedHead:head});
    await assertDelegationContext(guarded,{workspaceRoot:a,readHead});
    assert.equal(reads,1);
    await assert.rejects(assertDelegationContext(guarded,{workspaceRoot:b,readHead}),/worktree mismatch/);
    assert.equal(reads,1);
    await assert.rejects(assertDelegationContext({...guarded,expectedHead:'b'.repeat(40)},
      {workspaceRoot:a,readHead}),/HEAD changed/);
    for(const fields of [{expectedRoot:a},{expectedHead:head},{expectedRoot:'relative',expectedHead:head},
      {expectedRoot:a,expectedHead:'short'}]) assert.throws(()=>validateRequest({...request,...fields}));
  } finally {
    for(const dir of [a,b]) {
      assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir())+path.sep));
      assert.ok(path.basename(dir).startsWith('air-context-'));
      await rm(dir,{recursive:true,force:true});
    }
  }
});
test('delegation rejects path escape and unbounded requests', () => {
  for (const file of ['../a', '/a', 'C:/a', 'a\\b', '.git/config', '.air-agents/job', 'a/../../b']) {
    assert.throws(() => validateRequest({ ...request, mode: 'edit', allowedFiles: [file] }));
  }
  assert.throws(() => validateRequest({ ...request, mode: 'edit' }));
  assert.throws(() => validateRequest({ ...request, timeoutSeconds: 999999 }));
  assert.throws(() => validateRequest({ ...request, role: 'unknown' }));
  assert.deepEqual(validateRequest(request).allowedFiles, []);
  assert.equal(validateRequest(request).snapshot, 'default');
});
test('default snapshot omits evidence paths unless snapshot=full', () => {
  assert.equal(isEvidencePath('docs/evidence/x.bin'), true);
  assert.equal(snapshotIncludesPath('default', 'docs/evidence/x.bin'), false);
  assert.equal(snapshotIncludesPath('full', 'docs/evidence/x.bin'), true);
  assert.deepEqual(SNAPSHOT_SPARSE_PATTERNS, ['/*', '!/docs/evidence/']);
  assert.throws(() => validateRequest({
    ...request, mode: 'edit', allowedFiles: ['docs/evidence/receipt.json'],
  }), /snapshot:'full'/);
  assert.equal(validateRequest({
    ...request, mode: 'edit', allowedFiles: ['docs/evidence/receipt.json'], snapshot: 'full',
  }).snapshot, 'full');
  assert.throws(() => validateRequest({ ...request, snapshot: 'partial' }));
});
test('snapshot scope detects creations, modifications and deletions', () => {
  assert.deepEqual(changedFiles({ a: '1', b: '2', d: '4' }, { a: '3', c: '5', d: '4' }), ['a', 'b', 'c']);
});
test('sparse default materialize omits evidence; full opt-in keeps it; dirty excluded rejects', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'air-sparse-'));
  const git = (...args) => promisify(execFile)('git', ['-C', cwd, ...args], { windowsHide: true });
  const worktrees = [];
  try {
    await git('init');
    await git('config', 'user.email', 'air@example.com');
    await git('config', 'user.name', 'air');
    await writeFile(path.join(cwd, 'kept.txt'), 'keep');
    await mkdir(path.join(cwd, 'docs', 'evidence'), { recursive: true });
    await writeFile(path.join(cwd, 'docs', 'evidence', 'blob.bin'), 'evidence');
    await git('add', '-A');
    await git('commit', '-m', 'fixture');
    const head = (await git('rev-parse', 'HEAD')).stdout.trim();

    const sparse = path.join(cwd, 'wt-default');
    worktrees.push(sparse);
    await materializeSnapshotWorktree(cwd, sparse, head, 'default');
    await access(path.join(sparse, 'kept.txt'));
    await assert.rejects(access(path.join(sparse, 'docs', 'evidence', 'blob.bin')), { code: 'ENOENT' });

    const full = path.join(cwd, 'wt-full');
    worktrees.push(full);
    await materializeSnapshotWorktree(cwd, full, head, 'full');
    await access(path.join(full, 'docs', 'evidence', 'blob.bin'));

    await assertCleanExcludedSnapshotPaths(cwd, 'default');
    await writeFile(path.join(cwd, 'docs', 'evidence', 'blob.bin'), 'dirty');
    assert.ok((await dirtyPaths(cwd)).includes('docs/evidence/blob.bin'));
    await assert.rejects(assertCleanExcludedSnapshotPaths(cwd, 'default'), /Excluded snapshot paths changed/);
    await assertCleanExcludedSnapshotPaths(cwd, 'full');
  } finally {
    for (const wt of worktrees) {
      await promisify(execFile)('git', ['-C', cwd, 'worktree', 'remove', '--force', wt], { windowsHide: true }).catch(() => {});
    }
    assert.ok(path.resolve(cwd).startsWith(path.resolve(tmpdir()) + path.sep));
    assert.ok(path.basename(cwd).startsWith('air-sparse-'));
    await rm(cwd, { recursive: true, force: true });
  }
});
test('MCP handshake and tool discovery use clean JSON-RPC stdout', async () => {
  const child = spawn(process.execPath, ['tools/air-agents.mjs', 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = readline.createInterface({ input: child.stdout });
  const results = [];
  const collected = (async () => { for await (const line of lines) results.push(JSON.parse(line)); })();
  child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n' +
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n' +
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n' +
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cursor_status', arguments: { id: '../escape' } } }) + '\n' +
    JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cursor_start', arguments: { key: 'bad' } } }) + '\n' +
    JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'cursor_start', arguments: {
      ...request, expectedRoot:tmpdir(), expectedHead:'a'.repeat(40),
    } } }) + '\n');
  await collected;
  assert.equal(results[0].result.serverInfo.name, 'air-cursor');
  assert.deepEqual(results[1].result.tools.map(t => t.name), ['cursor_start', 'cursor_status', 'cursor_list']);
  assert.equal(results[2].result.isError, true);
  assert.equal(results[3].result.isError, true);
  assert.equal(results[4].result.isError, true);
  assert.match(results[4].result.content[0].text,/worktree mismatch.*no worker launched/);
  assert.ok(results[1].result.tools[0].inputSchema.required.includes('expectedRoot'));
  assert.ok(results[1].result.tools[0].inputSchema.required.includes('expectedHead'));
});
