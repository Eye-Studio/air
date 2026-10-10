import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const binary = resolve(process.argv[2] ?? join(root, 'native/target/debug/character-refit-probe.exe'));
const output = resolve(process.argv[3] ?? join(root, `.air-agents/evidence/character-refit-execution-${Date.now()}`));
mkdirSync(resolve(output, '..'), { recursive: true });
// Durable evidence must not overwrite a previous successful or failed run.
mkdirSync(output);
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const execute = (command, args) => {
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  if (r.error || r.signal) throw new Error(`Process did not complete: ${r.error ?? r.signal}`);
  return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
};
const report = { binary, binarySha256: digest(binary), fixtures: [], runs: [], acceptance: 'isolated numerical GPU execution only' };
const save = () => writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2));
const run = (name, shader, fixture, failure = null) => {
  const result = execute(binary, [shader, fixture]);
  const text = result.stdout + result.stderr;
  writeFileSync(join(output, `${name}.txt`), text);
  const accepted = failure ? result.exitCode === 1 && text.includes(failure)
    : result.exitCode === 0 && text.includes('PASS: character-refit-probe Vulkan execution;');
  report.runs.push({ name, shaderSha256: digest(shader), fixtureSha256: digest(fixture),
    exitCode: result.exitCode, expectedFailure: failure, accepted });
  save();
  if (!accepted) throw new Error(`${name} failed its acceptance gate: ${text.slice(-2500)}`);
  console.log(`${name}: ${failure ? 'negative control rejected' : 'GPU PASS'}`);
};
try {
  for (const authored of [false, true]) {
    const fixture = join(output, authored ? 'authored.json' : 'small.json');
    const generated = execute(process.execPath, [join(root, 'tools/character-refit-fixture.mjs'), fixture,
      ...(authored ? ['--authored'] : [])]);
    if (generated.exitCode !== 0) throw new Error(`Fixture generation failed: ${generated.stderr}`);
    report.fixtures.push({ path: fixture, sha256: digest(fixture), authored });
    run(authored ? 'authored' : 'small', `${fixture}.wgsl`, fixture);
  }
  const fixture = join(output, 'small.json');
  const original = readFileSync(`${fixture}.wgsl`, 'utf8');
  const controls = [
    ['uv-corruption', 'output[o + 9u] = pose[uvBase + a * 2u];',
      'output[o + 9u] = 0.25;', 'tri 0 uv/pad 9'],
    ['uv-clamping', 'output[o + 10u] = pose[uvBase + a * 2u + 1u];',
      'output[o + 10u] = clamp(pose[uvBase + a * 2u + 1u], 0.0, 1.0);', 'tri 0 uv/pad 10'],
    ['uv-signed-zero-loss', 'output[o + 9u] = pose[uvBase + a * 2u];',
      'output[o + 9u] = abs(pose[uvBase + a * 2u]);', 'tri 0 uv/pad 9'],
    ['missing-status-reset', 'atomicStore(&status, 0u);', '// intentionally missing reset',
      'recovered-original round 0 prefix 0: status 1 != 0'],
    ['missing-reduction', 'let node = metadata[params.phase.x + gid.x];',
      'if (gid.x < params.phase.y) { return; }\n  let node = metadata[params.phase.x + gid.x];',
      'node 0 slot'],
  ];
  for (const [name, needle, replacement, failure] of controls) {
    if (original.split(needle).length !== 2) throw new Error(`${name}: mutation anchor not unique`);
    const shader = join(output, `${name}.wgsl`);
    writeFileSync(shader, original.replace(needle, replacement));
    run(name, shader, fixture, failure);
  }
  report.completed = new Date().toISOString(); save();
  console.log('PASS: full-mesh refit execution and five executed negative controls; not game FPS/M4/RHI acceptance');
} catch (error) {
  report.error = String(error); save(); throw error;
}
