import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const priorName = 'indirect-primary-frame-20261109';
const limit = 32 * 1024 * 1024;
const addition = '  assert.deepEqual(errors,[]);\n';

/** Archive only. No GPU imports, execution, source rewriting, or promotion. */
export async function packResidentPrefixEvidence(directory, output) {
  assert.ok(isAbsolute(directory) && isAbsolute(output));
  const rawReport = await readFile(join(directory, 'report.json'));
  const report = JSON.parse(rawReport);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.ok(report.pins && typeof report.pins === 'object');
  const inputs = new Map([['report.json', rawReport]]);
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);
    assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes <= limit);
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    const bytes = await readFile(join(directory, name));
    assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
    inputs.set(name, bytes);
  }
  for (const name of await readdir(directory)) {
    if (inputs.has(name)) continue;
    assert.ok(['completed.json', 'progress.json'].includes(name), `Unaccounted run file: ${name}`);
    inputs.set(name, await readFile(join(directory, name)));
  }
  for (const name of ['stdout.log', 'stderr.log']) {
    inputs.set(name, await readFile(join(dirname(directory), name)));
  }
  const executed = inputs.get('source-tools__resident-prefix-cost-gpu.mjs');
  const postRun = await readFile(new URL('./resident-prefix-cost-gpu.mjs', import.meta.url));
  const anchor = "  await save('report.json',{...result,compiles,errors,pins});return result;";
  const original = executed.toString();
  assert.equal(original.split(anchor).length, 2);
  assert.deepEqual(Buffer.from(original.replace(anchor, addition + anchor)), postRun,
    'Only the post-GPU final errors assertion may differ; preserve executed bytes');
  inputs.set('post-run-tools__resident-prefix-cost-gpu.mjs', postRun);

  // Fixed sibling only: never accept an arbitrary path from an evidence index.
  const priorRoot = join(dirname(output), priorName);
  const previousRaw = await readFile(join(priorRoot, 'index.json'));
  const previous = JSON.parse(previousRaw), reusable = new Map();
  for (const run of Object.values(previous.runs)) {
    for (const pin of Object.values(run.artifacts)) {
      assert.match(pin.sha256, /^[a-f0-9]{64}$/);
      assert.equal(pin.file, `blobs/${pin.sha256}.gz`);
      reusable.set(pin.sha256, pin);
    }
  }
  inputs.set('prior-primary-index.json', previousRaw);
  await mkdir(output); await mkdir(join(output, 'blobs'));
  const blobs = new Map(), artifacts = {};
  for (const [name, bytes] of inputs) {
    assert.ok(bytes.length <= limit);
    const hash = sha(bytes);
    if (!blobs.has(hash)) {
      const prior = reusable.get(hash);
      if (prior) {
        const stored = await readFile(join(priorRoot, `blobs/${hash}.gz`));
        assert.equal(stored.length, prior.storedBytes); assert.equal(sha(stored), prior.storedSha256);
        const raw = gunzipSync(stored, { maxOutputLength: limit });
        assert.deepEqual(raw, bytes); assert.equal(raw.length, prior.bytes);
        blobs.set(hash, { ...prior, file: `../${priorName}/blobs/${hash}.gz` });
      } else {
        const stored = gzipSync(bytes, { level: 9 }), file = `blobs/${hash}.gz`;
        await writeFile(join(output, file), stored, { flag: 'wx' });
        blobs.set(hash, { file, bytes: bytes.length, sha256: hash,
          storedBytes: stored.length, storedSha256: sha(stored) });
      }
    }
    artifacts[name] = blobs.get(hash);
  }
  const all = [...blobs.values()], local = all.filter(pin => pin.file.startsWith('blobs/'));
  const index = {
    version: 1, decision: 'rejected-default-promotion',
    scope: 'Lossless retained D3D12 component A/B only. Observed outputs bit-exact; utility allowed 1 F16 ULP. Small steady-state reduction does not offset compilation regression. Not ordinary frontend, full-frame FPS, native parity, visual acceptance or a new GPU run.',
    execution: { child: 34196, session: 20221, exitCode: 0, wallSeconds: 56.492,
      provenance: 'Coordinator-reported process receipt; retained stdout/stderr are empty, not independent process verification.' },
    sourceReversal: { executed: 'source-tools__resident-prefix-cost-gpu.mjs',
      postRun: 'post-run-tools__resident-prefix-cost-gpu.mjs', addition, anchor,
      scope: 'Post-run CPU success gate only; the final assertion was NOT in the executed GPU source.' },
    artifacts, blobs: all.length, localBlobs: local.length, reusedBlobs: all.length - local.length,
    localStoredBytes: local.reduce((n, pin) => n + pin.storedBytes, 0),
    referencedStoredBytes: all.reduce((n, pin) => n + pin.storedBytes, 0),
  };
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  return { artifacts: inputs.size, blobs: index.blobs, localBlobs: index.localBlobs,
    reusedBlobs: index.reusedBlobs, localStoredBytes: index.localStoredBytes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await packResidentPrefixEvidence(...process.argv.slice(2)));
}
