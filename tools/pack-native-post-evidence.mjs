import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';

const [vulkan, dx12, binary, output] = process.argv.slice(2);
assert.ok([vulkan, dx12, binary, output].every(isAbsolute));
await mkdir(output);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const files = [];
const save = async (file, bytes) => {
  await writeFile(join(output, file), bytes, { flag: 'wx' });
  files.push({ file, bytes: bytes.length, sha256: hash(bytes) });
};
for (const [name, input, backend] of [['vulkan', vulkan, 'Vulkan'], ['dx12', dx12, 'Dx12']]) {
  await mkdir(join(output, name));
  const report = JSON.parse(await readFile(join(input, 'gpu/report.json')));
  assert.equal(report.passed, true); assert.equal(report.backend, backend);
  assert.deepEqual(report.validation_errors, []); assert.equal(report.ordinary_accepted, false);
  assert.ok(report.changed_components[0] > 0); assert.equal(report.changed_components[1], 0);
  for (const file of ['stdout.log', 'stderr.log']) await save(name + '/' + file, await readFile(join(input, file)));
  for (const file of ['input-color.bin', 'input-focus.bin', 'sharp-uniform.bin', 'defocused-uniform.bin',
    'sharp-post.bin', 'defocused-post.bin', 'post.wgsl', 'report.json']) {
    await save(name + '/' + file, await readFile(join(input, 'gpu', file)));
  }
}
await mkdir(join(output, 'sources'));
const sources = [];
for (const path of ['native/src/gfx/uniforms.rs', 'native/src/gfx/pro_frame.rs', 'native/src/gfx/renderer.rs',
  'native/src/gfx/post_gpu_tests.rs', 'native/src/gfx/scene_abi_tests.rs', 'shaders/webgpu/post.js']) {
  const bytes = Buffer.from((await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
  const file = 'sources/' + path.replaceAll('/', '_') + '.txt'; await save(file, bytes);
  sources.push({ path, file, sha256: hash(bytes) });
}
await writeFile(join(output, 'index.json'), JSON.stringify({
  binarySha256: hash(await readFile(binary)), sources, files,
  scope: 'Native Vulkan/DX12 post input policy only; no full game, bokeh beauty or FPS acceptance',
}, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ files: files.length, sources: sources.length }));
