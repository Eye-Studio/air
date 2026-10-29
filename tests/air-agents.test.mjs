import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateRequest, changedFiles, cursorPermissions, baseline, pruneSnapshotFiles } from '../tools/air-agents.mjs';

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
test('delegation rejects path escape and unbounded requests', () => {
  for (const file of ['../a', '/a', 'C:/a', 'a\\b', '.git/config', '.air-agents/job', 'a/../../b']) {
    assert.throws(() => validateRequest({ ...request, mode: 'edit', allowedFiles: [file] }));
  }
  assert.throws(() => validateRequest({ ...request, mode: 'edit' }));
  assert.throws(() => validateRequest({ ...request, timeoutSeconds: 999999 }));
  assert.throws(() => validateRequest({ ...request, role: 'unknown' }));
  assert.deepEqual(validateRequest(request).allowedFiles, []);
});

test('reviewers support bounded joint decomposition but cannot become code executors', async () => {
  for (const role of ['air_unity_reviewer', 'air_unreal_reviewer', 'air_performance_reviewer']) {
    const result = validateRequest({ ...request, role, phase: 'decompose', timeoutSeconds: 90 });
    assert.equal(result.phase, 'decompose');
    assert.equal(result.mode, 'review');
    assert.throws(() => validateRequest({ ...request, role, mode: 'edit', allowedFiles: ['file.js'] }), /read-only/);
    const definition = await readFile(new URL('../.codex/agents/' + role.replaceAll('_', '-') + '.toml', import.meta.url), 'utf8');
    assert.ok(definition.includes('name = "' + role + '"'));
    assert.match(definition, /decomposition phase/);
    assert.match(definition, /30 lines/);
  }
  assert.equal(validateRequest({ ...request, mode: 'edit', allowedFiles: ['file.js'] }).phase, 'implement');
  for (const options of [{ phase: 'unknown' }, { phase: 'implement' },
    { phase: 'decompose', mode: 'edit', allowedFiles: ['file.js'] }])
    assert.throws(() => validateRequest({ ...request, ...options }), /phase|Phase/);
});
test('snapshot scope detects creations, modifications and deletions', () => {
  assert.deepEqual(changedFiles({ a: '1', b: '2', d: '4' }, { a: '3', c: '5', d: '4' }), ['a', 'b', 'c']);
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
    JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cursor_start', arguments: { key: 'bad' } } }) + '\n');
  await collected;
  assert.equal(results[0].result.serverInfo.name, 'air-cursor');
  assert.deepEqual(results[1].result.tools.map(t => t.name), ['cursor_start', 'cursor_status', 'cursor_list']);
  assert.equal(results[2].result.isError, true);
  assert.equal(results[3].result.isError, true);
});
