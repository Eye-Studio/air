import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';
const [dawn, destination] = process.argv.slice(2);
assert.ok(dawn && destination);
const out = resolve(destination), logs = { stdout: [], stderr: [] };
await mkdir(out);
const owner = await runOwnedProcess(process.execPath,
  [fileURLToPath(new URL('./direct-shadow-frame-gpu.mjs', import.meta.url)), resolve(dawn), join(out, 'probe'), 'directional-sky-reset-cost'],
  { deadlineMs: 300000, onOutput(name, bytes) { logs[name].push(bytes); } });
for (const [name, parts] of Object.entries(logs)) await writeFile(join(out, name + '.log'), Buffer.concat(parts));
await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2));
console.log(JSON.stringify(owner)); if (!owner.passed) process.exitCode = 1;
