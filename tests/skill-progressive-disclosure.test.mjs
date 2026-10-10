import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const skill = new URL('skills/air-render-validation/SKILL.md', root);
const archive = new URL('skills/air-render-validation/references/validation-history-2026-10-10.md', root);
const normalize = text => text.replace(/\r\n/g, '\n').trimEnd() + '\n';

test('render validation entrypoint stays bounded and routes to existing evidence', () => {
  const text = normalize(readFileSync(skill, 'utf8'));
  assert.ok(text.split('\n').length <= 100, 'move conditional history into references');
  assert.match(text, /^---\nname: air-render-validation\ndescription: "[^"\n]+"\n---\n/);
  assert.match(text, /references\/validation-history-2026-10-10\.md/);
  assert.ok(existsSync(archive));
  const paths = new Set(text.match(/(?:docs\/[\w.-]+|skills\/feature-map)\.md/g));
  assert.ok(paths.size >= 8, 'retain specific validation and publication routes');
  for (const path of paths) assert.ok(existsSync(new URL(path, root)), path);
  assert.match(text, /Core-only startup FPS/);
  assert.match(text, /Historical evidence never establishes current completion/);
  assert.match(text, /Scene menu currently reloads the page/);
  assert.match(text, /Do not claim native\/Metal\/M4 parity/);
});

test('frozen validation archive retains exact primary and selected knowledge snapshots', () => {
  const text = normalize(readFileSync(archive, 'utf8'));
  const body = text.split('## Primary Workspace Snapshot\n\n');
  assert.equal(body.length, 2);
  const snapshots = body[1].split('\n## Selected Release Snapshot, 33c787f4\n\n');
  assert.equal(snapshots.length, 2);
  const expected = [
    '657ace23bc8532c997298088d36d913047e06f1b49c5cac141c0ddd5aed7274e',
    'b2fd760e0b43b6219c2b0aa9b8be76604decf1ae710207613e8ee4d40d7a36bd',
  ];
  snapshots.forEach((snapshot, i) => assert.equal(
    createHash('sha256').update(normalize(snapshot)).digest('hex'), expected[i],
    'archive is immutable; add a new reference instead of rewriting historical evidence',
  ));
});
