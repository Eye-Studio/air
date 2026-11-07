import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export async function pack([gpu, native, output, mode = 'visibility']) {
  if (![gpu, native, output].every(p => typeof p === 'string' && isAbsolute(p))) throw RangeError('Require absolute GPU/native/NEW archive paths');
  if (!['visibility', 'direct', 'integration'].includes(mode)) throw RangeError('Unknown aperture evidence mode');
  await mkdir(output);
  const files = [], sources = [], sha = b => createHash('sha256').update(b).digest('hex');
  const save = async (name, bytes) => {
    await mkdir(dirname(join(output, name)), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' }); files.push({ file: name, bytes: bytes.length, sha256: sha(bytes) });
  };
  const report = JSON.parse(await readFile(join(gpu, 'report.json'), 'utf8'));
  await mkdir(join(output, 'gpu')); await mkdir(join(output, 'native')); await mkdir(join(output, 'sources'));
  for (const [file, pin] of Object.entries(report.pins)) {
    if (!/^[\w.-]+$/.test(file)) throw Error('Unsafe retained GPU path');
    const bytes = await readFile(join(gpu, file));
    if (bytes.length !== pin.bytes || sha(bytes) !== pin.sha256) throw Error('GPU input/output pin mismatch');
    await save(`gpu/${file}`, bytes);
  }
  await save('gpu/report.json', await readFile(join(gpu, 'report.json')));
  const catalog = JSON.parse(await readFile(join(native, 'manifest.json'), 'utf8'));
  for (const record of catalog.records) {
    if (!/^(?:[\w-]+\/)?[\w.-]+\.wgsl$/.test(record.file)) throw Error('Unsafe native path');
    const bytes = await readFile(join(native, record.file));
    if (bytes.length !== record.bytes || sha(bytes) !== record.sha256) throw Error('Native source pin mismatch');
    await save(`native/${record.file}`, bytes);
  }
  await save('native/manifest.json', await readFile(join(native, 'manifest.json')));
  if (mode === 'visibility') await save('native/naga.json', await readFile(join(native, 'naga.json')));
  else if (mode === 'direct') for (const profile of new Set(catalog.records.map(r => r.profile))) {
    if (!['lab', 'world-dry', 'world-dry-relief'].includes(profile)) throw Error('Unexpected optical Direct profile');
    await save(`native/${profile}/graph.json`, await readFile(join(native, profile, 'graph.json')));
  }
  const sourcePaths = mode === 'visibility' ? ['shaders/webgpu/ray-primary-entry.js', 'shaders/webgpu/ray-pass-manifest.js',
    'engine/render/aperture-visibility-frame.mjs', 'native/tools/export-aperture-visibility.mjs', 'tools/aperture-visibility-gpu.mjs']
    : mode === 'direct' ? ['shaders/webgpu/ray-direct-transport-builder.js', 'shaders/webgpu/ray-pro-gbuffer.js', 'shaders/webgpu/ray-header.js',
      'engine/render/aperture-visibility-frame.mjs', 'native/tools/export-aperture-direct.mjs', 'tools/aperture-direct-gpu.mjs']
      : ['shaders/webgpu/ray-aperture-integration.js', 'engine/render/aperture-integration-frame.mjs',
        'native/tools/export-aperture-integration.mjs', 'tools/aperture-integration-gpu.mjs'];
  for (const path of sourcePaths) {
    const bytes = Buffer.from((await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
    const file = `sources/${sources.length}.txt`; await save(file, bytes);
    sources.push({ path, file, sha256: sha(bytes) });
  }
  const index = { schemaVersion: 1, files, sources,
    scope: mode === 'visibility' ? 'Actual D3D12 unshaded aperture visibility; five shared Naga exports. No full DOF/native-runtime/FPS acceptance.'
      : mode === 'direct' ? 'Actual D3D12 five-stage dry optical Direct HDR; fifteen shared Naga exports. No full DOF/native-runtime/FPS acceptance.'
        : 'Actual D3D12 frame-local optical HDR arithmetic integration; two shared Naga exports. No uniform-disc, full DOF, native-runtime or FPS acceptance.' };
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  return index;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  pack(process.argv.slice(2)).then(index => console.log(JSON.stringify({ files: index.files.length, sources: index.sources.length })))
    .catch(error => { console.error(error); process.exitCode = 1; });
