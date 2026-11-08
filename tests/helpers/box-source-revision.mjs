import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../../tools/helpers/optical-evidence-reader.mjs';

const sha = source => createHash('sha256').update(source).digest('hex');
const normalize = source => {
  if (typeof source !== 'string') throw TypeError('Box revision source string required');
  return source.replaceAll('\r\n', '\n');
};
export const BOX_SOURCE_REVISION = Object.freeze({
  archive: 'ray-box-exit-normal-20261108',
  entryV0FunctionSha256: 'f0df7420b4806b223b61617fb437a49fd15f03ff52173cc8a152de5f5f55b1ce',
  exitV1FunctionSha256: '41b5e89108bc70b639ed34e6820e8310f68abe8d9dcdeb5d42cbb16c3a4d7df6',
});

function boxFunction(source, expectedHash) {
  const matches = [...source.matchAll(/\bfn\s+intersectBox\s*\(/g)];
  assert.equal(matches.length, 1, 'Exactly one intersectBox required');
  const start = matches[0].index, open = source.indexOf('{', start);
  assert.ok(open >= 0, 'Box function body required');
  let end = open, depth = 1;
  while (depth && ++end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
  }
  assert.equal(depth, 0, 'Unclosed box function');
  const text = source.slice(start, end + 1);
  assert.equal(sha(text), expectedHash, 'Unrecognized intersectBox revision');
  return { start, end: end + 1, text };
}

const reader = await createOpticalEvidenceReader(new URL('../../docs/evidence/ray-box-exit-normal-20261108/', import.meta.url));
const oldBytes = await reader.readArtifact('historical-ray-scene.js.txt');
const newBytes = await reader.readArtifact('source-shaders__webgpu__ray-scene.js.txt');
// Pin the authenticated revision pair independently of the mutable index.
assert.equal(sha(oldBytes), 'a2dd8c514f269b0cb7e961384a1f5b21854b7410117b9c9bc16bcbb5c4d70564');
assert.equal(sha(newBytes), 'a5cfa4ccb6c4a7e8ec52c7005ab4e0b5ccdb21cb2cab4e799d7507ef5d424761');
const oldScene = normalize(oldBytes.toString()), newScene = normalize(newBytes.toString());
const oldFunction = boxFunction(oldScene, BOX_SOURCE_REVISION.entryV0FunctionSha256);
boxFunction(newScene, BOX_SOURCE_REVISION.exitV1FunctionSha256);

/** Exact source-evolution assertion, not a GPU/native requalification. Both
 * recognized functions are mandatory; all other source must remain identical. */
export function assertBoxSourceRevision(previous, current) {
  previous = normalize(previous); current = normalize(current);
  const before = boxFunction(previous, BOX_SOURCE_REVISION.entryV0FunctionSha256);
  const after = boxFunction(current, BOX_SOURCE_REVISION.exitV1FunctionSha256);
  const restored = current.slice(0, after.start) + before.text + current.slice(after.end);
  assert.equal(restored, previous, 'Unreviewed source drift outside intersectBox');
}
assertBoxSourceRevision(oldScene, newScene);

/** Restore only the authenticated whole scene chunk before VM evaluation.
 * Already historical sources and any additional current scene edits reject. */
export function restoreEntryNormalV0Scene(source) {
  source = normalize(source);
  const current = boxFunction(source, BOX_SOURCE_REVISION.exitV1FunctionSha256);
  const restored = source.slice(0, current.start) + oldFunction.text + source.slice(current.end);
  assert.equal(restored, oldScene, 'Unreviewed scene drift outside intersectBox');
  assertBoxSourceRevision(restored, source);
  return restored;
}
