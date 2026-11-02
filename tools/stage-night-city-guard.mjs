import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildNightCityGuardFixture } from './night-city-guard-fixture.mjs';

const output = resolve(process.argv[2] || 'dist/tests');
await mkdir(output, {recursive:true});
await writeFile(resolve(output,'night-city-guard-fixture.json'),
  JSON.stringify(await buildNightCityGuardFixture()));
await copyFile(new URL('../tests/night-city-guard-gpu.html',import.meta.url),
  resolve(output,'night-city-guard-gpu.html'));
console.log(JSON.stringify({output,scope:'Research numeric GPU gate, not production or FPS'}));
