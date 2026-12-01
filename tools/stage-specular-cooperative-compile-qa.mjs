import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const [destination] = process.argv.slice(2);
if (process.argv.length !== 3 || !isAbsolute(destination)) {
  throw Error('Usage: stage-specular-cooperative-compile-qa.mjs <existing absolute QA directory>');
}
const { ray } = await loadRayTransport('specular');
const { builder: selector } = await loadRayTransport('glass');
const original = await readFile(new URL(
  '../native/shaders/generated/ray-profiles/world-dry-relief/specular-solar-lighting.wgsl',
  import.meta.url,
), 'utf8');
const sky = ray.createSpecularCooperativeSkyPassWGSL(original, {
  worldGeometry: true, primaryWater: false, cloudTransport: false, bytesPerPixel: 384,
});
const site = 'let skyColor = getSkyColor(leaf.rd);';
if (original.split(site).length !== 2) throw Error('Expected exactly one native Solar sky call');
const remainder = selector.selectStageModuleSource(
  original.replace(site, 'let skyColor = leaf.color;'), 'specularMain',
);
if (/\bfn getSkyColor\b/.test(remainder)) throw Error('Unexpected atmospheric sky closure in remainder');
for (const [file, source] of [
  ['cooperative-native-sky.wgsl', sky],
  ['cooperative-native-solar-remainder.wgsl', remainder],
]) {
  await writeFile(join(destination, file), source, { flag: 'wx' });
  console.log(`${file}: ${Buffer.byteLength(source)} bytes`);
}
