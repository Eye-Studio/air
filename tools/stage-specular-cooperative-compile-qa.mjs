import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildSpecularCooperativeQaPair } from './helpers/specular-cooperative-qa.mjs';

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
const { sky, remainder } = buildSpecularCooperativeQaPair(original, ray, selector);
for (const [file, source] of [
  ['cooperative-native-sky.wgsl', sky],
  ['cooperative-native-solar-remainder.wgsl', remainder],
]) {
  await writeFile(join(destination, file), source, { flag: 'wx' });
  console.log(`${file}: ${Buffer.byteLength(source)} bytes`);
}
