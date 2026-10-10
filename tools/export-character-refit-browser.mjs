import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { createHash } from 'node:crypto';

const input = resolve(process.argv[2]);
const output = resolve(process.argv[3]);
const inputBytes = readFileSync(input);
const fixture = JSON.parse(inputBytes.toString('utf8'));
mkdirSync(dirname(output), { recursive: true });
mkdirSync(output); // Refuse replacing evidence from an earlier execution.
const files = {};
const sources = {};
for (const path of [
  'tests/character-refit-gpu.mjs', 'rhi/character-shadow-refit-pass.mjs',
  'engine/character/shadow-bvh.mjs', 'engine/character/shadow-gpu-plan.mjs',
  'engine/character/shadow-gpu-input.mjs', 'engine/render/frame-buffer-admission-source.mjs',
  'shaders/webgpu/character-shadow-refit.js',
]) {
  sources[path] = createHash('sha256').update(readFileSync(new URL(`../${path}`, import.meta.url))).digest('hex');
}
function binary(name, data) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  writeFileSync(join(output, name), bytes);
  files[name] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  return name;
}
const cases = fixture.cases.filter(c => c.expectStatus === 0).map((c, index) => {
  const pose = Float32Array.from(c.pose);
  for (const offset of c.negativeZeroPose ?? []) pose[offset] = -0;
  const expected = Float32Array.from(c.expected);
  for (const offset of c.negativeZeroExpected ?? []) expected[offset] = -0;
  return { name: c.name, model: c.model,
    pose: binary(`pose-${index}.bin`, pose),
    expected: binary(`expected-${index}.bin`, expected) };
});
const manifest = {
  inputSha256: createHash('sha256').update(inputBytes).digest('hex'),
  vertexCount: fixture.vertexCount, triangleCount: fixture.triangleCount,
  nodeCount: fixture.nodeCount,
  indices: binary('indices.bin', Uint32Array.from(fixture.metadata.slice(0, fixture.triangleCount * 3))),
  topology: binary('topology.bin', Float32Array.from(fixture.topology)),
  cases, files, sources,
  acceptance: 'Exported fixtures only; no GPU execution or gameplay acceptance.',
};
writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ output, cases: cases.length, files: Object.keys(files).length }));
