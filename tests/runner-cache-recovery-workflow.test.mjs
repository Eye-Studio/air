import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../.github/workflows/runner-cache-recovery.yml', import.meta.url), 'utf8');

test('cache recovery is manual, opt-in and independent of disk-full runner', () => {
  assert.match(code, /workflow_dispatch:/);
  assert.match(code, /type: boolean\s+default: false/);
  assert.match(code, /runs-on: ubuntu-latest/);
  assert.match(code, /timeout-minutes: 10/);
  assert.doesNotMatch(code, /^\s+(push|schedule|pull_request):/m);
});

test('recovery gates host, active builders, private Air cache age and disk headroom', () => {
  for (const required of ['fsaint-vps-2', '/opt/actions-runner', 'docker context show', "pgrep -f '^docker build '",
    'description~="/app/dist/assets/world/terrain/global/tiles-60s"', 'until=48h', 'shared=false', 'inuse=false',
    'timeout 60s docker buildx du "$@"', "if [ '${{ inputs.reclaim }}' = true ]", '20971520',
    'timeout 180s docker buildx prune --force "$@"']) assert.ok(code.includes(required), required);
  assert.doesNotMatch(code, /--all|--volumes|docker (?:system|image|container|volume) prune|docker image rm|\brm\s+-|systemctl|docker compose/);
  assert.equal([...code.matchAll(/docker buildx prune/g)].length, 1);
});
