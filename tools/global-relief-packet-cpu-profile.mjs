import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = 'b8dc75749753c84ab8282deddb6871f2e7e1c389';
const sourcePath = 'engine/terrain/global-relief.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const normalized = text => text.replaceAll('\r\n', '\n');

export async function profileReliefPackets() {
  const bytes = await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url));
  const sources = {
    baseline: normalized(execFileSync('git', ['show', `${baseline}:${sourcePath}`], { cwd: root, encoding: 'utf8', windowsHide: true })),
    candidate: normalized(await readFile(new URL('../' + sourcePath, import.meta.url), 'utf8')),
  };
  const contractURL = new URL('../engine/terrain/global-relief-contract.mjs', import.meta.url);
  const modules = {};
  for (const [variant, source] of Object.entries(sources)) {
    assert.equal(source.split("'./global-relief-contract.mjs'").length, 2);
    modules[variant] = await import('data:text/javascript;base64,' + Buffer.from(source.replace(
      "'./global-relief-contract.mjs'", JSON.stringify(contractURL.href))).toString('base64'));
  }
  const radii = [6371000, 1737400, 6378137];
  const expected = new Map(), runs = [];
  // Interleave complete independent field owners; exclude decode and hashing
  // from packet timings. The first packet is retained separately from warm reuse.
  for (const variant of ['baseline', 'candidate', 'candidate', 'baseline', 'baseline', 'candidate']) {
    const field = modules[variant].decodeGlobalRelief(bytes);
    const samples = [];
    for (let index = 0; index < 13; index++) {
      const radius = radii[index % radii.length];
      const start = performance.now();
      const packet = field.gpuPacket(radius);
      const ms = performance.now() - start;
      const packetHash = hash(Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength));
      if (!expected.has(radius)) expected.set(radius, packetHash);
      assert.equal(packetHash, expected.get(radius), `Packet equality ${variant}/${radius}`);
      samples.push({ radius, ms, bytes: packet.byteLength, sha256: packetHash });
    }
    runs.push({ variant, first: samples[0], repeated: samples.slice(1) });
  }
  const summary = {};
  for (const variant of Object.keys(sources)) {
    const samples = runs.filter(run => run.variant === variant).flatMap(run => run.repeated.map(sample => sample.ms)).sort((a,b) => a-b);
    summary[variant] = { count: samples.length, medianMs: samples[Math.floor(samples.length / 2)],
      p95Ms: samples[Math.ceil(samples.length * .95) - 1] };
  }
  return { version: 1, baseline, sourcePath, sources, sourceHashes: Object.fromEntries(
    Object.entries(sources).map(([name,source]) => [name, hash(source)])),
    contractHash: hash(await readFile(contractURL)), input: { bytes: bytes.length, sha256: hash(bytes) },
    radii, runs, summary,
    scope: 'CPU gpuPacket only on actual global ETOPO data. Decode, hashing, network, fine composition, GPU upload/render and browser FPS excluded.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.equal(process.argv.length, 3, 'Output path required');
  const report = await profileReliefPackets();
  await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ input: report.input, summary: report.summary, scope: report.scope }));
}
