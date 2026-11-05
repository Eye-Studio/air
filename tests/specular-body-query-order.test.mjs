import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { bodyQueryBeforeLocals } from '../rhi/specular-body-query-order.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const scene = (await loadRayTransport('specular')).ray.createRaySceneWGSL();
const start = scene.indexOf('fn traceOpaqueSceneResult(');
const end = scene.indexOf('\n}\n', start) + 2;
const canonical = scene.slice(start, end);
const query = '  let bodyHit = intersectGravityBodyHit(ro, rd);\n';
const local = '  var hit = makeHit();\n';
const sha = value => createHash('sha256').update(value).digest('hex');

function verify(source) {
  const actual = bodyQueryBeforeLocals(source);
  const at = source.indexOf(canonical);
  assert.ok(at >= 0);
  const moved = actual.slice(at, at + canonical.length);
  assert.equal(actual.length, source.length);
  assert.equal(actual.slice(0, at), source.slice(0, at));
  assert.equal(actual.slice(at + canonical.length), source.slice(at + canonical.length));
  assert.equal(moved.split(query).length, 2);
  assert.ok(moved.includes(query + local));
  assert.equal(moved.replace(query, ''), canonical.replace(query, ''));
  assert.equal(actual, source.slice(0, at) + canonical.replace(query, '').replace(local, query + local)
    + source.slice(at + canonical.length));
  // tBody stays at the old query site; application, strict ties and raw return are untouched.
  const tail = '  let tBody = bodyHit.t;\n';
  assert.equal(moved.slice(moved.indexOf(tail)), canonical.slice(canonical.indexOf(tail)));
  assert.ok(moved.includes('tBody < hit.t'));
  assert.ok(moved.endsWith('  return SceneTraceResult(hit, tBody);\n}'));
  assert.throws(() => bodyQueryBeforeLocals(actual), /shape/);
  return actual;
}

test('canonical source pin and single-statement-only move, with foreign helpers untouched', () => {
  assert.equal(sha(canonical), '60c78274e2623a0651eb3ed11cd90ab500b38a53dc1f83aea8263165216025ad');
  verify('fn foreign() {\n' + query + local + '}\n' + canonical + '\nfn tail() {}\n');
});

for (const [name, source] of [
  ['missing function', 'fn foreign() {}'],
  ['duplicate function', canonical + '\n' + canonical],
  ['alternate duplicate declaration', canonical + '\nfn  traceOpaqueSceneResult () {}'],
  ['foreign signature', canonical.replace('skipRing: f32', 'skipRing: u32')],
  ['missing query', canonical.replace(query, '')],
  ['duplicate query', canonical.replace(query, query + query)],
  ['conditional query', canonical.replace(query, '  if (true) {\n' + query + '  }\n')],
  ['changed ray', canonical.replace('intersectGravityBodyHit(ro, rd)', 'intersectGravityBodyHit(ro, -rd)')],
  ['changed tie', canonical.replace('tBody < hit.t', 'tBody <= hit.t')],
  ['changed full return', canonical.replace('SceneTraceResult(hit, tBody)', 'SceneTraceResult(hit, hit.t)')],
  ['foreign body use', canonical.replace(query, query + '  consume(bodyHit);\n')],
  ['changed primitive logic', canonical.replace('tSphere < hit.t', 'tSphere <= hit.t')],
  ['truncated function', canonical.slice(0, -1)],
  ['commented function', '/* ' + canonical + ' */'],
  ['nested function', 'fn foreign() {\n' + canonical + '\n}'],
  ['unterminated comment', canonical + '\n/*'],
]) test(`rejects ${name}`, () => {
  assert.throws(() => bodyQueryBeforeLocals(source), /shape/);
});

test('rejects non-string input', () => {
  for (const value of [undefined, null, 7, {}, new Uint8Array()]) {
    assert.throws(() => bodyQueryBeforeLocals(value), TypeError);
  }
});

test('optional frame-217 decoded capture: pinned bytes and only the query moves', {
  skip: !process.env.AIR_SPECULAR_CAPTURE_SMOKE,
}, () => {
  const bytes = readFileSync(process.env.AIR_SPECULAR_CAPTURE_SMOKE);
  assert.equal(sha(bytes), '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596');
  const capture = decodeSpecularCapture(bytes);
  const stages = capture.manifest.stages.filter(stage => stage.id === 'specularExpand');
  assert.equal(stages.length, 1);
  const source = stages[0].code;
  assert.equal(sha(source), '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859');
  const changed = verify(source);
  assert.equal(sha(changed), '9d07c5133affe25c533669040b99902bb8cea21f3b7c12c33cf328658167ea43');
});
