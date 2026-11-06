import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { solarPrefixSource, solarPrefixCapture } from '../tools/solar-prefix-capture.mjs';
import { hierarchyReliefCapture, hierarchyEmptyWGSL } from '../tools/relief-hierarchy-capture.mjs';
import { snapshotCapturedRelief } from '../tools/captured-height-hierarchies.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const path = process.env.AIR_HIERARCHY_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const input = existsSync(path) ? readFileSync(path) : null;
const capturedTest = (name, fn) => test(name, { skip: !input && `Capture absent: ${path}` }, fn);
const sha = b => createHash('sha256').update(b).digest('hex');
function decode(b) {
  const n = b.readUInt32LE(8);
  assert.equal(b.subarray(0, 8).toString(), 'AIRSPC01');
  assert.equal(b.length, 16 + n + b.readUInt32LE(12));
  return { meta: JSON.parse(b.subarray(16, 16 + n)), payload: b.subarray(16 + n) };
}
let fixture;
async function setup() {
  if (!fixture) {
    const { builder } = await loadRayTransport('specular');
    const range = builder.functionRange, original = decode(input);
    const hierarchy = hierarchyReliefCapture(input, range);
    const bytes = solarPrefixCapture(input, range), candidate = decode(bytes);
    const oldSolar = original.meta.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
    const solar = candidate.meta.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
    fixture = { range, original, hierarchy, bytes, candidate, oldSolar, solar, inputSha: sha(input) };
  }
  return fixture;
}

test('unpinned sources and captures reject before lookup, including malformed types', () => {
  const fail = () => assert.fail('Source pin must reject before lookup');
  for (const source of [null, undefined, '', 'fn fake() {}', new String('')]) {
    assert.throws(() => solarPrefixSource(source, fail, {}), /Audited Solar prefix source required/);
  }
  for (const bytes of [null, new Uint8Array(16), Buffer.alloc(16), Buffer.from('AIRSPC01')]) {
    assert.throws(() => solarPrefixCapture(bytes, fail), /Original217 hierarchy capture required/);
  }
});

capturedTest('source and capture pins reject mutation and reinjection without input mutation', async () => {
  const f = await setup(), fail = () => assert.fail('Pin must reject first');
  assert.equal(sha(f.oldSolar), 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f');
  for (const source of [f.oldSolar + '\n', f.solar, f.oldSolar.replace('1024', '1023')]) {
    assert.throws(() => solarPrefixSource(source, fail, f.hierarchy.contract), /Audited Solar prefix source required/);
  }
  const mutated = Buffer.from(input); mutated[mutated.length - 1] ^= 1;
  for (const b of [mutated, input.subarray(0, -1), f.bytes, f.hierarchy.bytes]) {
    assert.throws(() => solarPrefixCapture(b, fail), /Original217 hierarchy capture required/);
  }
  assert.equal(sha(input), f.inputSha);
});

capturedTest('only sky body-view and root change; all remaining original source is exact', async () => {
  const { solar, oldSolar, range, hierarchy } = await setup();
  const suffix = hierarchyEmptyWGSL(hierarchy.contract, { arithmeticMetadata: true })
    + '\nvar<private> solarPrefixAllowed: bool = false;\n';
  assert.ok(solar.endsWith(suffix));
  let restored = solar.slice(0, -suffix.length);
  for (const match of oldSolar.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const name = match[1];
    if (['getSkyColorInternal', 'intersectGlobalReliefDistance'].includes(name)) continue;
    assert.equal(range(solar, name).text, range(oldSolar, name).text, name);
  }
  for (const name of ['getSkyColorInternal', 'intersectGlobalReliefDistance']) {
    const changed = range(restored, name), old = range(oldSolar, name);
    restored = restored.slice(0, changed.start) + old.text + restored.slice(changed.end);
  }
  assert.equal(restored, oldSolar, 'no other declarations, wrappers, patches, or entry code changed');
  const sky = range(solar, 'getSkyColorInternal').text;
  const call = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
  assert.equal(sky.replace(`  solarPrefixAllowed = true;\n${call}\n  solarPrefixAllowed = false;`, call),
    range(oldSolar, 'getSkyColorInternal').text);
  assert.equal((solar.match(/solarPrefixAllowed/g) || []).length, 4);
  assert.ok(sky.indexOf('solarPrefixAllowed = false;') < sky.indexOf('sunVisibilityFromCamera('));
});

capturedTest('bounded prepass precedes sampling; canonical 1024 loop and all later arithmetic are exact', async () => {
  const { solar, oldSolar, range } = await setup();
  const root = range(solar, 'intersectGlobalReliefDistance').text;
  const old = range(oldSolar, 'intersectGlobalReliefDistance').text;
  const begin = root.indexOf('  var t = tEnter;'), sample = root.indexOf('  var trace = globalReliefTraceSample(');
  assert.equal(root.slice(0, begin), old.slice(0, old.indexOf('  var t = tEnter;')));
  assert.ok(root.includes('let stepLimit = 1024;'));
  const tail = '  var f = trace.x;';
  assert.equal(root.slice(root.indexOf(tail)), old.slice(old.indexOf(tail)));
  const prepass = root.slice(begin, sample);
  assert.match(prepass, /if \(solarPrefixAllowed\)/);
  assert.match(prepass, /for \(var prefixStep = 0; prefixStep < 8; prefixStep\+\+\)/);
  assert.equal((root.match(/hierarchyEmptyTrace\(/g) || []).length, 1);
  assert.match(prepass, /if \(!\(empty.x > 0.0\)\) \{ break; \}/);
  assert.match(prepass, /let next = min\(t \+ empty.y \/ rdLen, tExit\);/);
  assert.match(prepass, /if \(!\(next > t\) \|\| !\(-empty.z > max\(0.05, abs\(next\) \* 1.0e-6\)\)\) \{ break; \}/);
  assert.match(root, /if \(skippedPrefix && !\(trace.x > max\(0.05, abs\(t\) \* 1.0e-6\)\)\) \{\s*t = tEnter;\s*trace = globalReliefTraceSample\(ro \+ rd \* t, rd, tangentSpeed\);\s*\}/);
});

// Scalar-position harness executes only translated prepass control flow with stub domains.
// It is not vector arithmetic, a world/source containment proof, or GPU execution.
async function harness() {
  const { solar, range } = await setup();
  const root = range(solar, 'intersectGlobalReliefDistance').text;
  const code = root.slice(root.indexOf('  var t = tEnter;'), root.indexOf('  var f = trace.x;'))
    .replace(/\b(?:var|let)\b/g, 'let');
  return new Function('solarPrefixAllowed', 'hierarchyEmptyTrace', 'globalReliefTraceSample', 'tExit', `
    const tEnter=10, rdLen=1, ro=0, rd=1, tangentSpeed=0, miss=-1;
    const globalRelief=Array(16).fill(0), u32=Math.trunc, min=Math.min, max=Math.max, abs=Math.abs;
    const globalReliefPointFrameAt=()=>({}), pointHeightCoordinate=()=>0;
    ${code}
    return {t, skippedPrefix, trace};`);
}

capturedTest('null skip and disabled flag preserve original sample position/arithmetic in CPU harness', async () => {
  const run = await harness();
  for (const allowed of [false, true]) {
    let domains = 0; const samples = [];
    const result = run(allowed, () => { domains++; return { x: -1, y: 999, z: -999 }; }, p => {
      samples.push(p); return { x: 2, y: 3, z: 4, w: 0 };
    }, 100);
    assert.equal(domains, allowed ? 1 : 0);
    assert.deepEqual(samples, [10]);
    assert.deepEqual(result, { t: 10, skippedPrefix: false, trace: { x: 2, y: 3, z: 4, w: 0 } });
  }
});

capturedTest('CPU harness limits domains and retries original entry for endpoint <= tolerance or NaN', async () => {
  const run = await harness();
  for (const endpoint of [-1, 0, 0.05, NaN]) {
    let domains = 0; const samples = [];
    const result = run(true, () => { domains++; return { x: 1, y: 2, z: -1 }; }, p => {
      samples.push(p); return { x: samples.length === 1 ? endpoint : 3 };
    }, 100);
    assert.equal(domains, 8);
    assert.deepEqual(samples, [26, 10]);
    assert.equal(result.t, 10);
    assert.equal(result.trace.x, 3);
  }
  let domains = 0;
  assert.equal(run(true, () => { domains++; return { x: 1, y: 2, z: -1 }; }, () => ({ x: 1 }), 11), -1);
  assert.equal(domains, 1, 'exit clamp terminates prepass');
  for (const empty of [{ x: 1, y: 0, z: -1 }, { x: 1, y: 2, z: -0.05 }, { x: 1, y: NaN, z: -1 }]) {
    assert.equal(run(true, () => empty, () => ({ x: 1 }), 100).t, 10);
  }
  const distantSamples = [];
  const distant = run(true, () => ({ x: 1, y: 1e6, z: -100 }), p => {
    distantSamples.push(p);
    return { x: distantSamples.length === 1 ? p * 1e-6 : 3 };
  }, 1e9);
  assert.deepEqual(distantSamples, [8000010, 10], 'relative endpoint tolerance also retries at equality');
  assert.equal(distant.t, 10);
});

capturedTest('four other stages and append-only 45912-byte hierarchy payload stay exact', async () => {
  const { original, candidate, hierarchy } = await setup(), prepared = decode(hierarchy.bytes);
  assert.equal(original.meta.manifest.stages.length, 5);
  assert.equal(hierarchy.indexBytes, 45912);
  assert.deepEqual(candidate.payload, prepared.payload, 'entire payload equals existing hierarchy upload');
  const expected = structuredClone(prepared.meta);
  for (let i = 0; i < original.meta.manifest.stages.length; i++) {
    const old = original.meta.manifest.stages[i], next = candidate.meta.manifest.stages[i];
    if (old.id !== 'specularSolarLighting') assert.deepEqual(next, old);
    expected.manifest.stages[i].code = next.code;
  }
  assert.deepEqual(candidate.meta, expected, 'metadata differs from hierarchy upload only in stage code');
  for (const key of ['inputs', 'output']) for (const old of original.meta[key]) {
    const next = candidate.meta[key].find(r => r.id === old.id);
    for (let i = 0; i < old.parts.length; i++) {
      const p = old.parts[i], q = next.parts[i];
      assert.deepEqual(candidate.payload.subarray(q.offset, q.offset + p.byteLength),
        original.payload.subarray(p.offset, p.offset + p.byteLength), `${key}:${old.id}:${i}`);
    }
  }
  const { snapshot } = snapshotCapturedRelief(input);
  assert.equal(snapshot.mappingCertificate, false);
  assert.equal(snapshot.portableWgslCertificate, false);
  assert.equal(snapshot.published, false);
});

capturedTest('repeat generation is deterministic, independently owned, and leaves input intact', async t => {
  const f = await setup(), again = solarPrefixCapture(input, f.range);
  assert.deepEqual(again, f.bytes);
  assert.notStrictEqual(again.buffer, f.bytes.buffer);
  const saved = sha(f.bytes); again.fill(0);
  assert.equal(sha(f.bytes), saved);
  assert.equal(sha(input), f.inputSha);
  t.diagnostic(`Solar prefix candidate SHA256=${saved}; source/control-flow only, numerical certificate OPEN`);
});
