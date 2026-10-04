import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('optional deployment notifications cannot block release gates or wait indefinitely', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const steps = workflow.split(/(?=^      - name:)/m).slice(1);
  const notifications = steps.filter(step => step.startsWith('      - name: Notify Telegram'));
  assert.equal(notifications.length, 7);
  for (const step of notifications) {
    assert.match(step, /^        continue-on-error: true$/m);
    assert.match(step, /curl -sS --connect-timeout 10 --max-time 20 --fail --proxy socks5h:\/\/127\.0\.0\.1:1088 -X POST/);
  }
  const gates = steps.filter(step => /^      - name: (Build & push frontend|Verify public HTTPS release)/.test(step));
  assert.equal(gates.length, 2);
  for (const gate of gates) assert.doesNotMatch(gate, /continue-on-error/);
});

test('Telegram NL tunnel is pinned, loopback-only and independently restartable', () => {
  const workflow = readFileSync(new URL('../.github/workflows/runner-network.yml', import.meta.url), 'utf8');
  assert.match(workflow, /-D 127\.0\.0\.1:1088/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /Restart=always/);
  assert.match(workflow, /d\.get\("ok"\).*message_id/);
  const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(deploy, /Telegram did not acknowledge/);
});
