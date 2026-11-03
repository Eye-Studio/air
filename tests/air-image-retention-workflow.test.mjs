import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../.github/workflows/air-image-retention.yml', import.meta.url), 'utf8');

test('image retention is opt-in, manual and restricted to Air local release tags', () => {
  assert.match(source, /workflow_dispatch:/);
  assert.match(source, /type: boolean\s+default: false/);
  assert.match(source, /for repo in ghcr.io\/eye-studio\/air-frontend ghcr.io\/eye-studio\/air-world-data;/);
  assert.ok(source.includes("grep -Eq '^[0-9a-f]{40}$'"));
  assert.doesNotMatch(source, /^\s+(push|schedule|pull_request):/m);
});

test('retention preserves newest releases, used images and Docker conflict protection', () => {
  for (const text of ['fsaint-vps-2', "pgrep -f '^docker build '", 'docker ps -aq',
    "docker container inspect --format '{{.Image}}'", 'grep -Fxq "$image_id"',
    'NR > 10 && NR <= 110', "'48 hours ago'", '"$removed" -lt 40', '20971520',
    'timeout 30s docker image rm "$ref"', "if [ '${{ inputs.reclaim }}' = true ]"]) {
    assert.ok(source.includes(text), text);
  }
  assert.doesNotMatch(source, /--force|--all|--volumes|\bprune\b|docker (?:stop|kill|compose)|docker image rm\s+-/);
  assert.equal([...source.matchAll(/docker image rm/g)].length, 1);
});
