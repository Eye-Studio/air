import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../.github/workflows/runner-diagnostics.yml', import.meta.url), 'utf8');

test('disk inspection is manual and independent of a disk-full self-hosted runner', () => {
  assert.match(source, /workflow_dispatch:/);
  assert.match(source, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(source, /^\s+(push|schedule|pull_request):/m);
  assert.doesNotMatch(source, /actions\/checkout|runs-on: self-hosted/);
  assert.match(source, /timeout-minutes: 5/);
});

test('inspection reuses deployment SSH identity without mutating storage or revealing environments', () => {
  for (const key of ['vars.SSH_HOST', 'vars.SSH_USER', 'secrets.SSH_KEY', 'vars.SSH_PORT']) {
    assert.ok(source.includes(key), key);
  }
  assert.match(source, /--filter 'reference=ghcr.io\/eye-studio\/air-\*'/);
  assert.match(source, /df -Pi/);
  assert.doesNotMatch(source, /\b(prune|truncate|rm|restart|stop|kill|down|pull)\b|docker inspect|printenv|TELEGRAM|GHCR_PAT/);
});

test('deployment checks build and Docker filesystems before starting image build', () => {
  const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const start = deploy.indexOf('- name: Check runner disk headroom');
  const end = deploy.indexOf('- name: Login GHCR', start);
  assert.ok(start > deploy.indexOf('- name: Notify Telegram (build started card)'));
  assert.ok(end > start && end < deploy.indexOf('- name: Build frontend image'));
  const gate = deploy.slice(start, end);
  for (const required of ['set -euo pipefail', 'LC_ALL=C', '$GITHUB_WORKSPACE', '$RUNNER_TEMP',
    '/var/lib/docker', '/var/lib/containerd', '20971520', 'exit 1']) assert.ok(gate.includes(required), required);
  assert.doesNotMatch(gate, /continue-on-error|prune|\|\| true/);
});
