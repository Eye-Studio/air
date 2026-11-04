import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
export async function stageCharacterSkinOwnerQa(destination, {hostDist = path.join(root,'dist')} = {}) {
  if (!path.isAbsolute(hostDist)) throw Error('Absolute existing host dist required');
  const host = await realpath(hostDist);
  const parent = path.join(host, 'tests');
  if (!destination || !path.isAbsolute(destination) || path.dirname(path.resolve(destination)) !== path.resolve(parent)
    || !/^character-skin-owner-qa-[a-z0-9-]+$/.test(path.basename(destination))) {
    throw Error('NEW absolute ROOT/dist/tests/character-skin-owner-qa-* directory required');
  }
  const result = await build({ absWorkingDir: root, entryPoints: ['tests/character-skin-owner-gpu.mjs'],
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
    outfile: 'character-skin-owner-gpu.mjs', metafile: true, logLevel: 'silent' });
  const html = await readFile(path.join(root, 'tests', 'character-skin-owner-gpu.html'));
  await mkdir(parent, { recursive: true });
  const actualParent = await realpath(parent);
  if (path.relative(host, actualParent) !== 'tests') throw Error('Staging parent escapes host dist/tests');
  await mkdir(destination); // Exclusive directory creation: never reuse or overwrite a QA fixture.
  const bundle = result.outputFiles[0].contents;
  await writeFile(path.join(destination, 'character-skin-owner-gpu.mjs'), bundle, { flag: 'wx' });
  await writeFile(path.join(destination, 'index.html'), html, { flag: 'wx' });
  const receipt = { destination: path.resolve(destination), bundleBytes: bundle.byteLength,
    bundleSha256: createHash('sha256').update(bundle).digest('hex'), inputs: Object.keys(result.metafile.inputs),
    runtime: 'NOT RUN', entrypoint: 'untouched' };
  await writeFile(path.join(destination, 'receipt.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return receipt;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await stageCharacterSkinOwnerQa(process.argv[2],
    process.argv[3] ? {hostDist:process.argv[3]} : undefined))); }
  catch (error) { console.error(error.stack ?? error); process.exitCode = 1; }
}
