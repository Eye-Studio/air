import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';

const args = process.argv.slice(2);
assert.equal(args.length, 4, 'Expected Dawn module, capture folder, stage id, output folder');
const out = resolve(args[3]);
await mkdir(out, { recursive: true });
const logs = { stdout: [], stderr: [] };
const result = await runOwnedProcess(process.execPath,
  [fileURLToPath(new URL('./rocket-core-compile.mjs', import.meta.url)), ...args], {
    deadlineMs: 75000,
    onOutput(stream, data) { logs[stream].push(data); },
  });
for (const stream of Object.keys(logs))
  await writeFile(join(out, stream + '.log'), Buffer.concat(logs[stream]));
await writeFile(join(out, 'owner.json'), JSON.stringify({ ...result,
  scope: 'Owned compile subprocess termination; not image or dispatch acceptance' }, null, 2));
console.log(JSON.stringify(result));
if (!result.passed) process.exitCode = 1;
