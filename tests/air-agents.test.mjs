import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { validateRequest, changedFiles, cursorPermissions } from '../tools/air-agents.mjs';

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
