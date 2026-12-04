import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializePointPairReliefSource as specialize } from '../tools/candidates/point-pair-relief-source.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange, source = ray.createGlobalReliefWGSL();
const output = specialize(source, range), marker = '// pointPairReliefSource:v3-v4-parent1\n';
const qaMarker = '// pointPairReliefTraceActorCoordinateQA:v1\n';
const names = ['globalReliefHeaderOk', 'globalReliefParentVersion', 'globalReliefSampleHeight', 'globalReliefNormal'];
const fn = (s, n) => range(s, n).text;
function restore(s, old) {
  let text = s.slice(marker.length);
  for (const name of names) if (old.includes(`fn ${name}(`)) text = text.replace(fn(text, name), fn(old, name));
  return text;
}
function header(text, packet) {
  const body = text.slice(text.indexOf('{') + 1, -1).replaceAll('&globalRelief', 'globalRelief')
    .replace(/\b(\d+)u\b/g, '$1');
  return new Function('globalRelief', 'globalReliefIndexOk', 'arrayLength', 'floor', 'abs', 'u32', 'f32',
    'GLOBAL_RELIEF_HDR', 'GLOBAL_RELIEF_MAX_W', 'GLOBAL_RELIEF_MAX_H', body)(packet,
    i => i >= 0 && i < packet.length, p => p.length, Math.floor, Math.abs, Math.trunc, Math.fround, 16, 4320, 2160);
}
function packet(version, fine, padding = 0, parent = 1) {
  const need = 24, primaryEnd = need + (fine ? 602 * 602 : 0);
  const d = primaryEnd + (parent === 2 ? 7 + 602 * 602 : 0), c = d + 49;
  const p = new Float32Array((version === 4 ? c + 49 : d + 49) + padding);
  p.set([version, 1, 4, 2, -10, 100, 2, 0, 0, fine ? need : 0, 602, 35, 12, .5, 10800, d]);
  if (parent === 2) p.set([primaryEnd + 7, 602, 35, 12, .5, 10800, .5], primaryEnd);
  for (const offset of version === 4 ? [d, c] : [d]) {
    p[offset] = parent; p[offset + 1] = parent === 2 ? primaryEnd : 0;
    p[offset + 2] = offset + 40; p[offset + 3] = 2;
    p[offset + 11] = 3; p[offset + 15] = 3; p[offset + 32] = 1;
    p[offset + 33] = 3855; p[offset + 36] = 1;
  }
  if (version === 4) { p[d + 37] = c; p[d + 38] = 1; p[d + 39] = 2; }
  return p;
}

test('only four pinned functions change; both point paths and entire solver remain byte-identical', () => {
  assert.equal(restore(output, source), source);
  for (const n of ['globalReliefField', 'globalReliefTraceSample', 'intersectGlobalReliefDistance', 'intersectGlobalRelief',
    'globalReliefPointActorMask', 'globalReliefPointLocalTrace', 'globalReliefPointTraceDistance',
    'globalReliefPointSampleAt', 'globalReliefPointFrameAt', 'globalReliefPrimaryHeight', 'globalReliefCoarseHeight']) {
    assert.equal(fn(output, n), fn(source, n));
  }
  const old = fn(source, 'globalReliefNormal'), current = fn(output, 'globalReliefNormal');
  const start = old.indexOf('  if (globalReliefParentVersion() == 2.0');
  const end = old.indexOf('  let gridHeight', start);
  assert.equal(current, old.slice(0, start) + '  \n' + old.slice(end));
  assert.match(current, /if \(globalRelief\[0\] == 4\.0\)/);
  assert.match(current, /eps = min\(eps,/);
  assert.equal(fn(output, 'globalReliefSampleHeight'), 'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return globalReliefPrimaryHeight(lat, lon);\n}');
});

test('canonical header v3/v4 parent1 with optional fine and padding; parent2 and other schemas reject', () => {
  const old = fn(source, names[0]), current = fn(output, names[0]);
  for (const version of [3, 4]) for (const fine of [false, true]) for (const padding of [0, 128]) {
    const p = packet(version, fine, padding);
    assert.equal(header(old, p), true); assert.equal(header(current, p), true);
    for (const badVersion of [0, 1, 2, 5, NaN]) {
      const q = p.slice(); q[0] = badVersion; assert.equal(header(current, q), false);
    }
    const pointer = p.slice(); pointer[p[15] + 1] = 1; assert.equal(header(current, pointer), false);
  }
  for (const version of [3, 4]) {
    const p = packet(version, true, 16, 2);
    assert.equal(header(old, p), true); assert.equal(header(current, p), false);
  }
  assert.match(current, /arrayLength\(&globalRelief\) < c \+ 40u \+ u32\(cw\) \* u32\(ch\)/);
  assert.doesNotMatch(current, /arrayLength\(&globalRelief\) ==/);
});

test('entire v4 guard retained; malformed actor/camera descriptor, bounds and truncation reject as canonical', () => {
  const old = fn(source, names[0]), current = fn(output, names[0]);
  const a = old.indexOf('    if (version == 4.0)'), b = old.indexOf('\n  }\n  if (parentVersion', a);
  assert.ok(current.includes(old.slice(a, b)));
  for (const fine of [false, true]) {
    const p = packet(4, fine), d = p[15], c = p[d + 37];
    const indices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
      ...[d, c].flatMap(o => [0, 1, 2, 3, 11, 15, 32, 33, 36, 37, 38, 39].map(x => o + x))];
    for (const index of indices) for (const value of [NaN, Infinity, -Infinity, -1, 0, .5, 1, 64, 1026]) {
      const q = p.slice(); q[index] = value;
      const expected = header(old, q) && (q[0] === 3 || q[0] === 4) && q[q[15]] === 1 && q[q[15] + 1] === 0;
      assert.equal(header(current, q), expected, `${fine}:${index}:${value}`);
    }
    for (const length of [d + 39, c - 1, c + 39, c + 48]) {
      assert.equal(header(old, p.subarray(0, length)), false);
      assert.equal(header(current, p.subarray(0, length)), false);
    }
  }
});

test('canonical and published directional variants leave every non-target function unchanged', () => {
  for (const reliefDirectionalBounds of [false, true]) {
    const graph = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true,
      globalRelief: true, primaryWater: false, cloudTransport: false, reliefDirectionalBounds });
    const s = graph.files['specular-expand.wgsl'], changed = specialize(s, range);
    assert.equal(restore(changed, s), s);
    for (const n of ['globalReliefField', 'globalReliefTraceSample', 'intersectGlobalReliefDistance', 'globalReliefPointLocalTrace']) {
      assert.equal(fn(changed, n), fn(s, n));
    }
    if (reliefDirectionalBounds) assert.equal(fn(changed, 'parentERPDirectionalTrace'), fn(s, 'parentERPDirectionalTrace'));
  }
});

test('trace actor coordinate QA replaces only globalReliefField after pair specialization', () => {
  const qa = specialize(source, range, { traceActorCoordinateQA: true });
  assert.match(qa, new RegExp('^' + marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + qaMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(qa.replace(fn(qa, 'globalReliefField'), fn(output, 'globalReliefField')).replace(qaMarker, ''), output);
  assert.notEqual(fn(qa, 'globalReliefField'), fn(output, 'globalReliefField'));
  assert.match(fn(qa, 'globalReliefField'), /let actorCoordinate = pointHeightCoordinate\(actorFrame, pos\)/);
  assert.match(fn(qa, 'globalReliefField'), /let actorMask = smoothstep/);
  assert.doesNotMatch(fn(qa, 'globalReliefField'), /globalReliefPointActorMask\(pos\)/);
  assert.doesNotMatch(fn(qa, 'globalReliefField'), /globalReliefPointSample\(pos\)/);
  for (const n of ['globalReliefTraceSample', 'intersectGlobalReliefDistance', 'globalReliefPointActorMask',
    'globalReliefPointLocalTrace', 'globalReliefPointSample', 'globalReliefPointSampleAt']) {
    assert.equal(fn(qa, n), fn(output, n), n);
  }
});

test('trace actor coordinate QA requires canonical pair output and rejects anchor drift', () => {
  const badField = fn(source, 'globalReliefField').replace('globalReliefPointSample(pos)', 'globalReliefPointSample( pos)');
  assert.throws(() => specialize(source.replace(fn(source, 'globalReliefField'), badField),
    range, { traceActorCoordinateQA: true }), /anchor drift/);
  assert.throws(() => specialize(output, range, { traceActorCoordinateQA: true }), /Unmodified/);
  assert.throws(() => specialize(specialize(source, range, { traceActorCoordinateQA: true }), range), /Unmodified/);
});

test('drift, duplicate functions, malformed ranges and repeated specialization fail closed; pure module', () => {
  for (const n of names) {
    const text = fn(source, n);
    assert.throws(() => specialize(source.replace(text, text.replace('{', '{\n// drift')), range), /policy drift/);
    assert.throws(() => specialize(source + '\n' + text, range), /range drift/);
  }
  for (const change of [r => ({ ...r, start: -1 }), r => ({ ...r, end: r.end + 1 }),
    r => ({ ...r, text: r.text + ' ' }), r => ({ ...r, start: r.start + .5 }), () => null]) {
    assert.throws(() => specialize(source, (s, n) => change(range(s, n))), /range drift/);
  }
  assert.throws(() => specialize(output, range), /Unmodified/);
  assert.throws(() => specialize('', range), /HeaderOk/);
  assert.throws(() => specialize(source, null), TypeError);
  assert.doesNotMatch(readFileSync(new URL('../tools/candidates/point-pair-relief-source.mjs', import.meta.url), 'utf8'),
    /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

const fallback = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga: four transport families dry/wet clear/cloud, canonical and published bounds', { skip: !validator }, t => {
  let count = 0;
  for (const reliefDirectionalBounds of [false, true]) for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
      primaryWater, cloudTransport, reliefDirectionalBounds };
    for (const build of [manifest.buildDirectTransportWGSL, manifest.buildGlassTransportWGSL,
      manifest.buildSpecularTransportWGSL, manifest.buildGlossyTransportWGSL]) {
      for (const s of Object.values(build(ray, params).files)) {
        if (!s.includes('fn globalReliefHeaderOk(')) continue;
        const result = spawnSync(validator, [], { input: specialize(s, range), encoding: 'utf8', windowsHide: true, timeout: 30000 });
        assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr); count++;
      }
    }
  }
  assert.ok(count >= 8); t.diagnostic(`Actual Naga modules: ${count}`);
});
