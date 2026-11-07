import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';

const [failed, vulkan, fxc, dxc, post, binary, output] = process.argv.slice(2);
assert.ok([failed, vulkan, fxc, dxc, post, binary, output].every(isAbsolute));
await mkdir(output);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const files = [];
const save = async (file, bytes) => {
  await writeFile(join(output, file), bytes, { flag: 'wx' });
  files.push({ file, bytes: bytes.length, sha256: hash(bytes) });
};
for (const [name, directory, backend] of [['vulkan', vulkan, 'Vulkan'], ['fxc', fxc, 'Dx12'], ['dxc', dxc, 'Dx12']]) {
  const report = JSON.parse(await readFile(join(directory, 'gpu/report.json')));
  assert.equal(report.passed, true); assert.equal(report.backend, backend);
  assert.equal(report.pipeline_count, 15); assert.equal(report.images_executed, false);
  assert.deepEqual(report.validation_errors, []); assert.equal(report.ordinary_accepted, false);
  if (name !== 'vulkan') assert.match(report.compiler, name === 'fxc' ? /^FXC/ : /^DXC/);
  await mkdir(join(output, name));
  for (const file of await readdir(join(directory, 'gpu'))) {
    assert.match(file, /^[a-zA-Z0-9_-]+\.(wgsl|json)$/);
    await save(name + '/' + file, await readFile(join(directory, 'gpu', file)));
  }
  for (const file of ['stdout.log', 'stderr.log']) await save(name + '/' + file, await readFile(join(directory, file)));
}
await mkdir(join(output, 'before'));
const failure = await readFile(join(failed, 'stderr.log'));
assert.match(failure.toString(), /redefinition of 'NagaRWDimensions2D'/);
for (const file of ['stdout.log', 'stderr.log']) await save('before/' + file, await readFile(join(failed, file)));
await save('before/full-outputRadiance.wgsl', await readFile(join(failed, 'gpu/full-outputRadiance.wgsl')));
await mkdir(join(output, 'post'));
const postReport = JSON.parse(await readFile(join(post, 'gpu/report.json')));
assert.equal(postReport.passed, true); assert.deepEqual(postReport.validation_errors, []);
assert.equal(postReport.changed_components[1], 0);
for (const file of await readdir(join(post, 'gpu'))) {
  assert.match(file, /^[a-zA-Z0-9_-]+\.(wgsl|json|bin)$/);
  await save('post/' + file, await readFile(join(post, 'gpu', file)));
}
await mkdir(join(output, 'sources'));
const sources = [];
for (const path of ['native/vendor/naga/src/back/hlsl/help.rs', 'native/vendor/naga/AIR-PATCH.md',
  'native/src/gfx/pro_image_pass.rs', 'native/src/gfx/dof_auxiliary_gpu_tests.rs', 'native/src/gfx/hlsl_profile_tests.rs',
  'native/tools/assemble-shaders.mjs', 'native/src/gfx/shader_profile.rs', 'native/build.rs']) {
  const bytes = Buffer.from((await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
  const file = 'sources/' + path.replaceAll('/', '_') + '.txt'; await save(file, bytes);
  sources.push({ path, file, sha256: hash(bytes) });
}
await save('profiles.json', await readFile(new URL('../native/shaders/generated/ray-native-profiles.json', import.meta.url)));
await writeFile(join(output, 'index.json'), JSON.stringify({ files, sources, binarySha256: hash(await readFile(binary)),
  scope: 'Native auxiliary pipeline/layout validation and separate post regression; no full DOF or game execution',
}, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ files: files.length, sources: sources.length }));
