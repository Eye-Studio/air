import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const paths = ['rhi/webgpu.js', 'rhi/webgpu-pro-pipelines.js',
  'rhi/webgpu-frame-targets.js', 'native/tools/assemble-shaders.mjs'];
const normalize = text => text.replaceAll('\r\n', '\n');
const hash = text => createHash('sha256').update(text).digest('hex');
const base = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
assert.equal(base, execFileSync('git', ['rev-parse', '76841e21f'], { encoding: 'utf8' }).trim(),
  'Capture requires the reviewed pre-integration revision');
const files = paths.map(path => {
  const before = normalize(execFileSync('git', ['show', `${base}:${path}`], { encoding: 'utf8' }));
  const after = normalize(readFileSync(path, 'utf8'));
  const diff = normalize(execFileSync('git', ['diff', '--no-ext-diff', '--no-color', '--unified=3', base, '--', path], { encoding: 'utf8' }));
  const hunks = [];
  for (const block of diff.split(/^@@[^\n]*\n/m).slice(1)) {
    const oldLines = [], newLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(' ') || line.startsWith('-')) oldLines.push(line.slice(1));
      if (line.startsWith(' ') || line.startsWith('+')) newLines.push(line.slice(1));
    }
    hunks.push({ before: oldLines.join('\n') + '\n', after: newLines.join('\n') + '\n' });
  }
  assert.ok(hunks.length, `No reviewed changes: ${path}`);
  let restored = after;
  for (const hunk of hunks) {
    assert.equal(restored.split(hunk.after).length, 2, `Ambiguous revision seam: ${path}`);
    restored = restored.replace(hunk.after, hunk.before);
  }
  assert.equal(restored, before, `Nonexact reversal: ${path}`);
  return { path, beforeHash: hash(before), afterHash: hash(after), hunks };
});
writeFileSync('tests/fixtures/sky-query-host-revision.json', JSON.stringify({ base, files }, null, 2) + '\n');
