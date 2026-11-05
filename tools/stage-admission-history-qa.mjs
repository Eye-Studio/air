import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function stageAdmissionHistoryQa(destination, { hostDist = path.join(root, 'dist') } = {}) {
  if (!path.isAbsolute(hostDist)) throw Error('Absolute existing host dist required');
  const host = await realpath(hostDist);
  const parent = path.join(host, 'tests');
  if (!destination || !path.isAbsolute(destination)
    || path.dirname(path.resolve(destination)) !== parent
    || !/^admission-history-qa-[a-z0-9-]+$/.test(path.basename(destination))) {
    throw Error('NEW absolute HOST/dist/tests/admission-history-qa-* directory required');
  }
  const result = await build({ absWorkingDir: root, entryPoints: ['tests/admission-history-gpu.mjs'],
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
    outfile: 'admission-history-gpu.mjs', metafile: true, logLevel: 'silent' });
  const html = await readFile(path.join(root, 'tests/admission-history-gpu.html'));
  const inputs = Object.keys(result.metafile.inputs);
  const inputSha256 = {};
  for (const input of inputs) inputSha256[input] = sha256(await readFile(path.resolve(root, input)));
  await mkdir(parent, { recursive: true });
  if (path.relative(host, await realpath(parent)) !== 'tests') throw Error('Staging parent escapes host dist/tests');
  await mkdir(destination); // A fixture is immutable: never reuse an existing destination.
  const bundle = result.outputFiles[0].contents;
  await writeFile(path.join(destination, 'admission-history-gpu.mjs'), bundle, { flag: 'wx' });
  await writeFile(path.join(destination, 'index.html'), html, { flag: 'wx' });
  const receipt = { destination: path.resolve(destination), bundleBytes: bundle.byteLength,
    bundleSha256: sha256(bundle), inputs, inputSha256, runtime: 'NOT RUN', entrypoint: 'untouched' };
  await writeFile(path.join(destination, 'receipt.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await stageAdmissionHistoryQa(process.argv[2],
    process.argv[3] ? { hostDist: process.argv[3] } : undefined))); }
  catch (error) { console.error(error.stack ?? error); process.exitCode = 1; }
}
