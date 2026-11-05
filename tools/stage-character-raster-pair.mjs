import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { createCharacterRasterPairFixture } from './character-raster-pair-fixture.mjs';
import { encodeCharacterRasterPairFixture, decodeCharacterRasterPairFixture } from './character-raster-pair-codec.mjs';

const [host, name, reuseFixture] = process.argv.slice(2);
if (!path.isAbsolute(host ?? '') || !/^character-raster-pair-[a-z0-9-]+$/.test(name ?? '')) throw Error('Absolute host dist and unique character-raster-pair-* name required');
const root = await realpath(host), parent = path.join(root, 'tests');
await mkdir(parent, { recursive: true });
if (path.dirname(await realpath(parent)) !== root) throw Error('Staging parent escapes host');
const directory = path.join(parent, name); await mkdir(directory);
const result = await build({ absWorkingDir: path.resolve(import.meta.dirname, '..'), entryPoints: ['tests/character-raster-pair-gpu.mjs'],
  bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', metafile: true, logLevel: 'silent' });
const fixture = reuseFixture ? await readFile(path.resolve(reuseFixture)) : Buffer.from(JSON.stringify(encodeCharacterRasterPairFixture(await createCharacterRasterPairFixture())));
decodeCharacterRasterPairFixture(JSON.parse(fixture));
const html = await readFile(new URL('../tests/character-raster-pair-gpu.html', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
await writeFile(path.join(directory, 'fixture.json'), fixture, { flag: 'wx' });
await writeFile(path.join(directory, 'runner.mjs'), result.outputFiles[0].contents, { flag: 'wx' });
await writeFile(path.join(directory, 'index.html'), html, { flag: 'wx' });
const receipt = { fixtureSha256: sha(fixture), bundleSha256: sha(result.outputFiles[0].contents),
  htmlSha256: sha(html), inputs: Object.keys(result.metafile.inputs), fixtureBytes: fixture.length,
  ordinaryEntrypointUnchanged: true, gpuAcceptance: false };
await writeFile(path.join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ directory, ...receipt }));
