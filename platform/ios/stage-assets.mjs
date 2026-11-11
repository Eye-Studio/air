import { mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { stageNativeRuntimeAssets } from '../../tools/native-runtime-assets-package.mjs';

const output = path.resolve(process.argv[2]);
const allowed = path.resolve(import.meta.dirname, 'build') + path.sep;
if (!output.startsWith(allowed)) throw Error('Expected generated iOS build directory');
const temporary = await mkdtemp(path.join(output, '.assets-'));
const rocket = JSON.parse(await readFile(path.join(output, 'rocket-mission.json'), 'utf8'));
await stageNativeRuntimeAssets({ destination: path.join(temporary, 'payload'), rocket });
// Only the generated payload below platform/ios/build is replaced.
await rm(path.join(output, 'payload'), { recursive: true, force: true });
await rename(path.join(temporary, 'payload'), path.join(output, 'payload'));
await rm(temporary, { recursive: true });
