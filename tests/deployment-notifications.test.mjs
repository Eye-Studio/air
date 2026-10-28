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
  const gates = steps.filter(step => /^      - name: (Build frontend image|Push frontend image|Build world data image|Push world data image|Verify public HTTPS release)/.test(step));
  assert.equal(gates.length, 5);
  for (const gate of gates) assert.doesNotMatch(gate, /continue-on-error/);
});

test('container compilation and registry transfers are separate observable fail-closed stages', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const steps = workflow.split(/(?=^      - name:)/m).slice(1);
  const names = ['Build frontend image', 'Push frontend image', 'Build world data image', 'Push world data image'];
  const indexes = names.map(name => steps.findIndex(step => step.startsWith(`      - name: ${name}\n`)));
  assert.ok(indexes.every((index, i) => index >= 0 && (!i || index > indexes[i - 1])));
  for (let i = 0; i < names.length; i++) {
    const step = steps[indexes[i]], image = i < 2 ? 'frontend' : 'world-data';
    assert.equal(steps.filter(value => value.startsWith(`      - name: ${names[i]}\n`)).length, 1);
    assert.ok(step.includes(`-${image}:${'${{ steps.meta.outputs.tag }}'}`));
    assert.doesNotMatch(step, /continue-on-error|\bif:/);
    if (i % 2 === 0) {
      assert.match(step, /docker build --progress=plain/);
      assert.doesNotMatch(step, /docker push/);
    } else {
      assert.match(step, /docker push/);
      assert.doesNotMatch(step, /docker build/);
    }
  }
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
