import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../../tools/helpers/optical-evidence-reader.mjs';
import { restorePreRenderTickSource } from './render-tick-source-revision.mjs';

const sha = source => createHash('sha256').update(source).digest('hex');
const normalize = source => {
  if (typeof source !== 'string') throw TypeError('Box revision source string required');
  return source.replaceAll('\r\n', '\n');
};
export const BOX_SOURCE_REVISION = Object.freeze({
  archive: 'ray-box-exit-normal-20261108',
  entryV0FunctionSha256: 'f0df7420b4806b223b61617fb437a49fd15f03ff52173cc8a152de5f5f55b1ce',
  exitV1FunctionSha256: '41b5e89108bc70b639ed34e6820e8310f68abe8d9dcdeb5d42cbb16c3a4d7df6',
  orbitalWrapperNormalizedSha256: '3e2fb02c265a9beab2a6ee9877de2a50e58308a1da963ec600c26f4cd65e39e2',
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

/** Reverse one reviewed JS-only option wrapper, not the orbitalGeometry:false
 * shader specialization. The entire normalized current file must match its pin;
 * its literal default WGSL must then reproduce the authenticated exit-v1 file.
 * No unknown wrappers, comments, function edits or other scene changes qualify. */
function unwrapReviewedOrbitalOption(source) {
  source = normalize(source);
  if (sha(source) !== BOX_SOURCE_REVISION.orbitalWrapperNormalizedSha256) return source;
  const opener = '    const source = `';
  const closer = '`;\n    if (options.orbitalGeometry !== false) return source;';
  const legacyOpener = '    return `';
  const legacyCloser = '`;\n  }';
  const start = source.indexOf(opener), end = source.indexOf(closer, start);
  const legacyStart = newScene.indexOf(legacyOpener), legacyEnd = newScene.indexOf(legacyCloser, legacyStart);
  assert.ok(start >= 0 && end > start && legacyStart >= 0 && legacyEnd > legacyStart, 'Reviewed scene template seams');
  assert.equal(source.indexOf(opener, start + 1), -1, 'Unique reviewed scene template');
  assert.equal(source.indexOf(closer, end + 1), -1, 'Unique reviewed scene wrapper');
  const restored = newScene.slice(0, legacyStart + legacyOpener.length)
    + source.slice(start + opener.length, end) + newScene.slice(legacyEnd);
  assert.equal(restored, newScene, 'Orbital wrapper changed authenticated default scene bytes');
  return restored;
}

/** Historical JS snapshot comparison only. Never use this to assemble the
 * absence variant or to label archived GPU outputs as newly executed. */
export function restoreDefaultOrbitalSceneWrapper(source) {
  source = normalize(source);
  if (source === newScene) return source;
  assert.equal(sha(source), BOX_SOURCE_REVISION.orbitalWrapperNormalizedSha256, 'Unreviewed orbital scene wrapper');
  return unwrapReviewedOrbitalOption(source);
}

/** Reverse ONLY the four scene argument routes, strict boolean guard and
 * default options object. Both whole manifest revisions are pinned; callers
 * must still compare with their independently authenticated archive snapshot. */
export function restoreDefaultOrbitalManifestWiring(source) {
  source = normalize(source);
  const previous = '822c4f456c9817a900838f4640f1c2c8f3aba8f04e076d5cd02664de72004e27';
  if (sha(source) === previous) return source;
  source = restorePreRenderTickSource('shaders/webgpu/ray-pass-manifest.js', source);
  assert.equal(sha(source), '1f60730c0ea6a09453bad1eab4efc035b0d899c48212e5f28616079f7f53eb38', 'Unreviewed orbital manifest wiring');
  const chunk = "{ fn: 'createRaySceneWGSL', args: ['sceneOptions'] }";
  const guard = "    if (params?.orbitalGeometry !== undefined && typeof params.orbitalGeometry !== 'boolean') {\n      throw TypeError('orbitalGeometry must be boolean');\n    }\n";
  const options = '      sceneOptions: { orbitalGeometry: params?.orbitalGeometry !== false },\n';
  assert.equal(source.split(chunk).length - 1, 4);
  assert.equal(source.split(guard).length - 1, 1);assert.equal(source.split(options).length - 1, 1);
  const restored = source.replaceAll(chunk, "{ fn: 'createRaySceneWGSL' }").replace(guard, '').replace(options, '');
  assert.equal(sha(restored), previous, 'Unexpected historical manifest bytes');
  return restored;
}

/** Exact source-evolution assertion, not a GPU/native requalification. Both
 * recognized functions are mandatory; all other source must remain identical. */
export function assertBoxSourceRevision(previous, current) {
  previous = normalize(previous); current = unwrapReviewedOrbitalOption(current);
  const before = boxFunction(previous, BOX_SOURCE_REVISION.entryV0FunctionSha256);
  const after = boxFunction(current, BOX_SOURCE_REVISION.exitV1FunctionSha256);
  const restored = current.slice(0, after.start) + before.text + current.slice(after.end);
  assert.equal(restored, previous, 'Unreviewed source drift outside intersectBox');
}
assertBoxSourceRevision(oldScene, newScene);

/** Restore only the authenticated whole scene chunk before VM evaluation.
 * The pinned default-byte-preserving JS wrapper can first be reversed.
 * Already historical sources and any additional current scene edits reject. */
export function restoreEntryNormalV0Scene(source) {
  source = unwrapReviewedOrbitalOption(source);
  const current = boxFunction(source, BOX_SOURCE_REVISION.exitV1FunctionSha256);
  const restored = source.slice(0, current.start) + oldFunction.text + source.slice(current.end);
  assert.equal(restored, oldScene, 'Unreviewed scene drift outside intersectBox');
  assertBoxSourceRevision(restored, source);
  return restored;
}
