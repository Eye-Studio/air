import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function exactInputs(directory, files) {
  const hashes = {};
  for (const [name, expected] of Object.entries(files)) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(name) || name === '.' || name === '..') throw Error('GPU fixture input basename');
    const bytes = await readFile(join(directory, name));
    if (!bytes.equals(Buffer.from(expected))) throw Error('GPU fixture current input mismatch: ' + name);
    hashes[name] = sha(bytes);
  }
  return hashes;
}

export async function executeGpuBufferFixture(directory, executor, files) {
  if (!isAbsolute(executor) || !files['fixture.json']) throw Error('Absolute executor and exact fixture required');
  const dir = resolve(directory), before = await exactInputs(dir, files), executableHash = sha(await readFile(executor));
  const nonce = randomUUID(), path = join(dir, `run-${nonce}.json`), started = new Date().toISOString();
  const child = spawnSync(executor, [join(dir, 'fixture.json'), path], { timeout: 120000, windowsHide: true, encoding: 'utf8' });
  if (child.error || child.status !== 0) throw Error(`GPU child failed without retry: ${child.error ?? child.stderr ?? child.status}`);
  if (!isDeepStrictEqual(before, await exactInputs(dir, files)) || executableHash !== sha(await readFile(executor))) throw Error('GPU inputs/executor changed during run');
  const receipt = { schema: 1, nonce, report: path, started, finished: new Date().toISOString(), executor,
    executorSHA256: executableHash, inputSHA256: before, reportSHA256: sha(await readFile(path)) };
  await writeFile(path + '.execution.json', JSON.stringify(receipt, null, 2));
  return path;
}

export async function readExecutedGpuBufferFixture(directory, reportPath, files) {
  const path = resolve(reportPath), receipt = JSON.parse(await readFile(path + '.execution.json'));
  if (receipt.schema !== 1 || receipt.report !== path || !/^[0-9a-f-]{36}$/.test(receipt.nonce)
    || !path.endsWith(`run-${receipt.nonce}.json`) || !isAbsolute(receipt.executor)) throw Error('GPU execution identity');
  if (!isDeepStrictEqual(receipt.inputSHA256, await exactInputs(resolve(directory), files))) throw Error('GPU execution input hashes');
  const bytes = await readFile(path);
  if (receipt.reportSHA256 !== sha(bytes) || receipt.executorSHA256 !== sha(await readFile(receipt.executor))) throw Error('GPU report/executor hash changed');
  return JSON.parse(bytes);
}
