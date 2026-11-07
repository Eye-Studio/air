import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export async function pack([gpu, native, output]) {
  if (![gpu, native, output].every(p => typeof p === 'string' && isAbsolute(p))) throw RangeError('Require absolute GPU/native/NEW archive paths');
  await mkdir(output);
  const files = [], sources = [], sha = b => createHash('sha256').update(b).digest('hex');
  const save = async (name, bytes) => {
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
    if (!/^[\w.-]+\.wgsl$/.test(record.file)) throw Error('Unsafe native path');
    const bytes = await readFile(join(native, record.file));
    if (bytes.length !== record.bytes || sha(bytes) !== record.sha256) throw Error('Native source pin mismatch');
    await save(`native/${record.file}`, bytes);
  }
  for (const file of ['manifest.json', 'naga.json']) await save(`native/${file}`, await readFile(join(native, file)));
  for (const path of ['shaders/webgpu/ray-primary-entry.js', 'shaders/webgpu/ray-pass-manifest.js',
    'engine/render/aperture-visibility-frame.mjs', 'native/tools/export-aperture-visibility.mjs', 'tools/aperture-visibility-gpu.mjs']) {
    const bytes = Buffer.from((await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
    const file = `sources/${sources.length}.txt`; await save(file, bytes);
    sources.push({ path, file, sha256: sha(bytes) });
  }
  const index = { schemaVersion: 1, files, sources,
    scope: 'Actual D3D12 unshaded aperture visibility; five shared Naga exports. No full DOF/native-runtime/FPS acceptance.' };
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  return index;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  pack(process.argv.slice(2)).then(index => console.log(JSON.stringify({ files: index.files.length, sources: index.sources.length })))
    .catch(error => { console.error(error); process.exitCode = 1; });
