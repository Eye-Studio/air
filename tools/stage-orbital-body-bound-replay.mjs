import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { orbitalBodyBoundExpand } from '../rhi/specular-orbital-body-bound.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = b => createHash('sha256').update(b).digest('hex');
export async function stageOrbitalBodyBoundReplay(capturePath, destination) {
  if (![capturePath, destination].every(p => p && path.isAbsolute(p)) || path.basename(path.dirname(destination)) !== 'tests'
      || !/^orbital-body-bound-replay-[a-z0-9-]+$/.test(path.basename(destination))) throw Error('Absolute capture and NEW private tests/orbital-body-bound-replay-* directory required');
  const bytes = await readFile(capturePath);
  const captureHash = sha(bytes);
  if (captureHash !== '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596') throw Error('Actual frame217 capture required');
  const capture = decodeSpecularCapture(bytes);
  const stage = capture.manifest.stages.find(s => s.id === 'specularExpand');
  const candidate = orbitalBodyBoundExpand(stage.code);
  const validator = process.env.AIR_WGSL_VALIDATOR;
  if (!validator) throw Error('Explicit existing Naga validator required before staging');
  const checked = spawnSync(validator, [], { input: candidate, encoding: 'utf8', timeout: 30000, windowsHide: true });
  if (checked.status !== 0 || checked.error) throw Error('Naga: ' + (checked.error || checked.stdout + checked.stderr));
  const files = new Map(), queue = ['tests/specular-browser-replay.html', 'tests/specular-browser-replay-runner.mjs'];
  let total = 0;
  while (queue.length) {
    const relative = queue.pop(); if (files.has(relative)) continue;
    const absolute = path.resolve(root, relative);
    if (!absolute.startsWith(path.resolve(root) + path.sep)) throw Error('Snapshot import escaped workspace');
    const content = await readFile(absolute); total += content.length;
    if (content.length > 2e6 || total > 20e6 || files.size > 256) throw Error('Snapshot budget');
    files.set(relative, content);
    for (const match of content.toString('utf8').matchAll(/\bfrom\s*['"](\.[^'"]+)['"]|\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)|\bsrc=['"](\.[^'"]+)['"]/g)) {
      const dependency = match[1] || match[2] || match[3];
      queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(relative), dependency)));
    }
  }
  await mkdir(destination);
  for (const [relative, content] of files) {
    const target = path.join(destination, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { flag: 'wx' });
  }
  await copyFile(capturePath, path.join(destination, 'tests/capture.airspc'), constants.COPYFILE_EXCL);
  if (sha(await readFile(path.join(destination, 'tests/capture.airspc'))) !== captureHash) throw Error('Staged capture identity');
  const receipt = { schema: 1, captureSha256: captureHash, captureBytes: bytes.length,
    referenceExpandSha256: sha(stage.code), candidateExpandSha256: sha(candidate), sourceFiles: files.size,
    sourceBytes: total, naga: 'PASS; not GPU compilation or runtime acceptance',
    gate: { allOutputsExact: true, measuredIntervalsPerArm: 64, minimumMedianGain: .05, p95MustNotIncrease: true },
    files: Object.fromEntries([...files].map(([n, b]) => [n, sha(b)])) };
  await writeFile(path.join(destination, 'snapshot.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return receipt;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  console.log(JSON.stringify(await stageOrbitalBodyBoundReplay(...process.argv.slice(2))));
