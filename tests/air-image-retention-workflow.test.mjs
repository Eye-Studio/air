import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const source = readFileSync(new URL('../.github/workflows/air-image-retention.yml', import.meta.url), 'utf8');
const bash = process.platform === 'win32'
  ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find(existsSync)
  : 'bash';
const shellOptions = { skip: !bash && 'Git Bash is not installed' };

function targetCase(value) {
  const block = source.match(/\bcase '\$\{\{[^\n]+\}\}' in[\s\S]*?\besac\b/);
  assert.ok(block, 'workflow has a target-validation shell case');
  return block[0].replace(/\$\{\{[^\n]+\}\}/, value);
}

function runShell(script) {
  const result = spawnSync(bash, ['--noprofile', '--norc', '-c', script], {
    encoding: 'utf8', timeout: 5000, windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, 'shell completed within its bound');
  return result;
}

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

test('source guard: manual target is a choice limited to 20/25/30 with default 25', () => {
  const input = source.match(/^      target_free_gib:\r?\n((?:        [^\n]*\r?\n)+)/m)?.[1];
  assert.ok(input, 'manual target input exists');
  assert.match(input, /type: choice/);
  assert.match(input, /default: '25'/);
  assert.deepEqual([...input.matchAll(/^          - '([^']+)'\r?$/gm)].map((m) => m[1]), ['20', '25', '30']);
});

test('source guard: target is allowlisted before shell interpolation and Docker inspection', () => {
  const expression = "${{ inputs.target_free_gib == '20' && '20' || inputs.target_free_gib == '25' && '25' || inputs.target_free_gib == '30' && '30' || 'invalid' }}";
  assert.ok(source.includes(`case '${expression}' in`));
  assert.ok(!source.includes('${{ inputs.target_free_gib }}'), 'no raw input enters shell');
  const validationEnd = source.indexOf('esac');
  assert.ok(validationEnd > source.indexOf(`case '${expression}' in`));
  assert.ok(validationEnd < source.indexOf('$(hostname)'));
  assert.ok(validationEnd < source.indexOf('docker '), 'validation precedes any Docker command');
  assert.match(source, /\[ "\$\(free_kb\)" -lt "\$target_kb" \] \|\| break/);
  assert.match(source, /\[ "\$\(free_kb\)" -ge "\$target_kb" \] \|\| \{/);
  assert.equal([...source.matchAll(/if \[ '\$\{\{ inputs\.reclaim \}\}' = true \]; then/g)].length, 2);
});

test('shell behavior: extracted case maps supported targets to their fixed KiB values', shellOptions, () => {
  for (const [choice, expected] of [['20', '20971520'], ['25', '26214400'], ['30', '31457280']]) {
    const result = runShell(`set -eu\n${targetCase(choice)}\nprintf '%s' "$target_kb"`);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected, choice);
  }
});

test('shell behavior: extracted case rejects unknown targets before continuing', shellOptions, () => {
  for (const choice of ['invalid', '', '19', '21', '025', '31', '25x']) {
    const result = runShell(`set -eu\n${targetCase(choice)}\nprintf 'UNSAFE_CONTINUATION'`);
    assert.equal(result.status, 1, choice);
    assert.match(result.stderr, /Invalid manual free-space target/);
    assert.equal(result.stdout, '', choice);
  }
});

test('shell behavior: stop and final validation use each selected target at its boundary', shellOptions, () => {
  const stop = source.match(/(\[ "\$\(free_kb\)" -lt [^\n]+?\]) \|\| break/)?.[1];
  const final = source.match(/(\[ "\$\(free_kb\)" -ge [^\n]+?\]) \|\| \{/)?.[1];
  assert.ok(stop, 'extracted loop stop predicate');
  assert.ok(final, 'extracted final validation predicate');
  for (const choice of ['20', '25', '30']) {
    for (const offset of [-1, 0, 1]) {
      const result = runShell(`set -eu\n${targetCase(choice)}
free_kb() { printf '%s' "$((target_kb + (${offset})))"; }
if ${stop}; then printf 'continue '; else printf 'stop '; fi
if ${final}; then printf 'pass'; else printf 'fail'; fi`);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, offset < 0 ? 'continue fail' : 'stop pass', `${choice} GiB, offset ${offset} KiB`);
    }
  }
});
