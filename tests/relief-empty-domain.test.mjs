import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { emptyDomainSource, emptyDomainCapture } from '../tools/relief-empty-domain.mjs';
import { analyzeEmptyDomainCounts, emptyDomainCountsCapture } from '../tools/relief-empty-domain-counts.mjs';

const { builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const capturePath = process.env.AIR_EMPTY_DOMAIN_CAPTURE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const input = process.env.AIR_EMPTY_DOMAIN_CAPTURE || existsSync(capturePath) ? readFileSync(capturePath) : null;
const captureTest = (name, body) => test(name, { skip: !input && 'Set AIR_EMPTY_DOMAIN_CAPTURE to retained217 capture' }, body);
function decode(bytes) {
  const size = bytes.readUInt32LE(8);
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
}
function encode(meta, payload = decode(input).payload) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(input.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}
const original = input ? decode(input) : null;
const ids = ['specularExpand', 'specularLighting', 'specularSolarLighting'];
const names = ['globalReliefPointLocalTrace', 'pointFusionLocalTrace', 'intersectGlobalReliefDistance'];
const variants = (original?.meta.manifest.stages || []).filter(stage => ids.includes(stage.id))
  .map(stage => ({ ...stage, candidate: emptyDomainSource(stage.code, range) }));
const fn = (source, name) => range(source, name).text;
function outsideChangedFunctions(source) {
  for (const name of names) {
    const part = range(source, name);
    source = source.slice(0, part.start) + `fn ${name}() {}` + source.slice(part.end);
  }
  return source;
}

captureTest('actual217 transforms all three distinct audited stages and only the three allowed functions', () => {
  assert.deepEqual(variants.map(v => v.id), ids);
  assert.equal(new Set(variants.map(v => v.code)).size, 3);
  for (const { id, code, candidate } of variants) {
    assert.notEqual(candidate, code, id);
    assert.equal(outsideChangedFunctions(candidate), outsideChangedFunctions(code), id);
    for (const match of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (!names.includes(match[1])) assert.equal(fn(candidate, match[1]), fn(code, match[1]), `${id}:${match[1]}`);
    }
  }
});

captureTest('helper keeps the complete original directional computation and changes only its final return', () => {
  const expression = '(max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen';
  for (const { code, candidate } of variants) for (const name of names.slice(0, 2)) {
    const old = fn(code, name), next = fn(candidate, name);
    const terminal = `  return vec3f(${expression}, reach, 1.0);`;
    assert.ok(old.endsWith(terminal + '\n}'));
    assert.equal(next.slice(0, next.indexOf('  let bound = ')), old.slice(0, old.indexOf(terminal)));
    assert.ok(next.includes(`  let bound = ${expression};`));
    assert.ok(next.endsWith('  return vec3f(bound, reach, tag);\n}'));
    assert.ok(next.indexOf('if (any(blendAxes))') < next.indexOf('var tag = 1.0;'));
    assert.equal((next.match(/globalReliefRadialAltitude\(pos\)/g) || []).length,
      (old.match(/globalReliefRadialAltitude\(pos\)/g) || []).length + 1);
    assert.equal((next.match(/globalReliefField\(/g) || []).length,
      (old.match(/globalReliefField\(/g) || []).length);
  }
});

captureTest('negative clearance has exact actor, numeric and domain admission guards in both helpers', () => {
  for (const { candidate } of variants) for (const name of names.slice(0, 2)) {
    const local = fn(candidate, name);
    for (const guard of [
      'globalRelief[0] == 3.0 && d == u32(globalRelief[15])',
      'uGravityBodyRadius() >= 1.0e6 && uGravityBodyRadius() <= 1.0e7',
      'abs(uCameraHeight()) <= 12000.0 && all(abs(pos - uCamPos()) < vec3f(10000.0))',
      'rdLen > 1.0e-12 && rdLen < 1.0e6 && reach > 0.0 && reach < 1.0e8',
      'radialRate.x > 1.0e-4 * rdLen',
      'let clearance = globalReliefRadialAltitude(pos) - heights.y - 0.25;',
      'if (clearance > 0.0) { tag = -clearance; }',
    ]) assert.ok(local.includes(guard), guard);
  }
});

captureTest('negative tags bypass spatial projection while the old flags retain the original rate math', () => {
  for (const { code, candidate } of variants) {
    const old = fn(code, names[2]), root = fn(candidate, names[2]);
    const start = old.indexOf('    var rate = '), end = old.indexOf('    let factor = ');
    const expected = old.slice(start, end).replace('if (trace.w < 0.5)', 'if (trace.w >= 0.0 && trace.w < 0.5)');
    assert.ok(root.includes(expected));
    assert.ok(!root.includes('if (trace.w < 0.5)'));
    for (const flag of [-100, -0.051, 0, 1]) {
      assert.equal(flag >= 0 && flag < 0.5, flag === 0);
    }
  }
});

captureTest('skip uses original reach, endpoint tolerance and retry exclusion without enlargement', () => {
  for (const { candidate } of variants) {
    const root = fn(candidate, names[2]);
    for (const text of [
      'let domainEnd = min(t + trace.z / rdLen, tExit);',
      'let emptyDomain = !retryConservative && trace.w < 0.0',
      '&& -trace.w > max(0.05, abs(domainEnd) * 1.0e-6);',
      'let stepT = select(min(abs(f) / rate * factor, trace.z / rdLen), trace.z / rdLen, emptyDomain);',
      'var tNext = min(t + stepT, tExit);',
    ]) assert.ok(root.includes(text), text);
  }
});

captureTest('endpoint rejection precedes all acceptance and retries independently of overrelax', () => {
  const rejection = 'if (emptyDomain && !(fNext > max(0.05, abs(tNext) * 1.0e-6))) {\n      retryConservative = true;\n      continue;\n    }';
  for (const { candidate } of variants) {
    const root = fn(candidate, names[2]);
    assert.ok(root.includes(rejection));
    const rejectAt = root.indexOf(rejection);
    for (const later of ['if (!emptyDomain && !retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0',
      'if (abs(fNext) <= tol)', 'if (f * fNext <= 0.0)', 'if (tNext >= tExit']) {
      assert.ok(root.indexOf(later) > rejectAt, later);
    }
    assert.ok(root.includes('let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);'));
    assert.ok(root.includes('t = tNext;\n    f = fNext;\n    trace = nextTrace;'));
  }
  for (const factor of [1, 1.5]) for (const endpoint of [-1, 0, 0.05, NaN]) {
    const empty = true, retry = empty && !(endpoint > 0.05);
    assert.equal(retry, true, `factor=${factor}, endpoint=${endpoint}`);
    assert.equal(!retry && -1 < 0, false);
    assert.equal(retry ? 1 : factor, 1);
  }
});

captureTest('source drift and reinjection fail before function range access for every stage', () => {
  for (const { code, candidate } of variants) {
    for (const bad of [null, '', code + '\n', code.replace('reach, 1.0', 'reach, 2.0'), candidate]) {
      assert.throws(() => emptyDomainSource(bad, () => assert.fail('pin must reject first')),
        /Audited empty-domain source required/);
    }
  }
});

captureTest('actual capture preserves input, payload, Prepare, Compose and all non-code metadata', () => {
  const saved = Buffer.from(input), output = emptyDomainCapture(input, range), changed = decode(output);
  assert.deepEqual(input, saved);
  assert.deepEqual(changed.payload, original.payload);
  assert.equal(output.length, 16 + output.readUInt32LE(8) + output.readUInt32LE(12));
  for (let i = 0; i < original.meta.manifest.stages.length; i++) {
    const before = original.meta.manifest.stages[i], after = changed.meta.manifest.stages[i];
    assert.equal(after.code, ids.includes(before.id) ? emptyDomainSource(before.code, range) : before.code);
    after.code = before.code;
  }
  assert.deepEqual(changed.meta, original.meta);
});

captureTest('capture rejects partial/malformed inputs, drift in each affected stage and reinjection', () => {
  for (const bad of [null, Buffer.alloc(15), input.subarray(0, -1), Buffer.concat([input, Buffer.alloc(1)])]) {
    assert.throws(() => emptyDomainCapture(bad, range), /Capture (framing|extent)/);
  }
  for (const id of ids) {
    const meta = structuredClone(original.meta);
    meta.manifest.stages.find(stage => stage.id === id).code += '\n// drift';
    assert.throws(() => emptyDomainCapture(encode(meta), range), /Audited empty-domain source required/);
  }
  assert.throws(() => emptyDomainCapture(emptyDomainCapture(input, range), range), /Audited empty-domain source required/);
});

captureTest('counter capture is separate, bounded and preserves all resources and ordinary candidate stages', () => {
  const candidate = decode(emptyDomainCapture(input, range));
  const counted = decode(emptyDomainCountsCapture(input, range));
  assert.deepEqual(counted.payload, original.payload);
  assert.equal(counted.meta.qaDiagnostic.maxPerChannel, 1025);
  assert.deepEqual(counted.meta.qaDiagnostic.channels,
    ['helperAdmissions', 'skipAttempts', 'enlargedAcceptedSkips', 'rejectedSkips']);
  for (const i of [0, 2, 3]) assert.equal(counted.meta.manifest.stages[i].code, candidate.meta.manifest.stages[i].code);
  const expand = counted.meta.manifest.stages[1].code;
  assert.ok(expand.includes('emptyDomain && trace.z / rdLen > min(abs(f) / rate * factor, trace.z / rdLen)'));
  assert.ok(expand.includes('emptyCounts = vec4u(0u);\n  let h2 = traceScene('));
  assert.ok(counted.meta.manifest.stages[4].code.includes(
    'select(0u, u32(specularStageRecords[recordIndex].atmosphereDist), ab != 0u)'));
  assert.throws(() => emptyDomainCountsCapture(emptyDomainCountsCapture(input, range), range), /Canonical dry capture required/);
});

test('counter analyzer rejects invalid geometry, nonfinite/fractional values and impossible counts', () => {
  const pixel = words => {
    const b = Buffer.alloc(8);
    words.forEach((v, i) => b.writeUInt16LE(v, i * 2));
    return b;
  };
  const empty = Buffer.alloc(8);
  assert.deepEqual(analyzeEmptyDomainCounts(empty, 1, 1).totals, [0, 0, 0, 0]);
  // Exact half words for admissions=4, attempts=3, enlarged=1, rejected=1.
  const good = analyzeEmptyDomainCounts(pixel([0x4400, 0x4200, 0x3c00, 0x3c00]), 1, 1);
  assert.deepEqual(good.totals, [4, 3, 1, 1]);
  assert.equal(good.acceptedSkips, 2);
  assert.equal(good.unchangedStepSkips, 1);
  for (const args of [[null, 1, 1], [empty, 0, 1], [empty, 1.5, 1], [empty, 2, 1], [empty, 1, 1e9]]) {
    assert.throws(() => analyzeEmptyDomainCounts(...args), /extent/);
  }
  for (const words of [[0x7c00, 0, 0, 0], [0x7e00, 0, 0, 0], [0xbc00, 0, 0, 0],
    [0x3800, 0, 0, 0], [0x6800, 0, 0, 0], [0x3c00, 0x4000, 0, 0],
    [0x4000, 0x3c00, 0x3c00, 0x3c00]]) {
    assert.throws(() => analyzeEmptyDomainCounts(pixel(words), 1, 1), /Invalid empty-domain pixel/);
  }
});

// A selected non-fused F32 arithmetic model, not GPU/compiler conformance.
test('outward sphere direction does not imply strictly monotone rounded radial altitude', () => {
  const F = Math.fround, add = (a, b) => F(a + b), mul = (a, b) => F(a * b);
  const sub = (a, b) => F(a - b);
  const dot = (a, b) => add(add(mul(a[0], b[0]), mul(a[1], b[1])), mul(a[2], b[2]));
  const R = 5813633.5, H = -5066.67333984375;
  const up = [-0.6043910980224609, 0.795022189617157, 0.05148899927735329];
  const p = [-2815.951416015625, 808.7457275390625, -2291.339599609375];
  const rd = [-0.788810133934021, -0.5847303867340088, -0.1893908977508545];
  const altitude = pos => {
    const vertical = dot(pos, up), tangent = pos.map((v, i) => sub(v, mul(up[i], vertical)));
    const h = add(H, vertical), tt = dot(tangent, tangent);
    return F(add(mul(h, add(mul(2, R), h)), tt)
      / add(F(Math.sqrt(add(mul(add(R, h), add(R, h)), tt))), R));
  };
  const q = p.map((v, i) => add(v, mul(rd[i], 0.01)));
  const radial = p.map((v, i) => v + up[i] * (R + H));
  const radialLength = Math.hypot(...radial);
  assert.ok(radial.reduce((s, v, i) => s + v * rd[i], 0) / radialLength > 0.0024);
  assert.equal(altitude(p), -2838.981689453125);
  assert.equal(altitude(q), -2838.98193359375);
  assert.equal(altitude(q) - altitude(p), -0.000244140625);
});
