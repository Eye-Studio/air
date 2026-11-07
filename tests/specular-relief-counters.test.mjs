import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { assertAuditedSingleRayExpand } from '../tools/specular-relief-queue.mjs';
import { countedReliefExpand, countedReliefCapture } from '../tools/specular-relief-counters.mjs';
import { RELIEF_WRAP_FAST_PATH } from '../tools/relief-wrap-capture.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const rootName = 'intersectGlobalReliefDistance';
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
// The counter tool audits pre-wrap historical sources, not today's generator.
function historicalPreWrapSource(source) {
  const anchor = 'fn globalReliefWrapX(cx: i32, width: i32) -> i32 {';
  assert.equal(source.split(anchor).length, 2, 'one exact wrap declaration');
  const wrap = range(source, 'globalReliefWrapX');
  const addedPrefix = anchor
    + '\n  // Most filtered neighbors are already in range or cross one longitude seam.'
    + RELIEF_WRAP_FAST_PATH;
  const originalTail = `  // Keep remainder operands nonnegative on every backend, including at ix=-1.
  // -1-cx also stays representable when cx is the minimum signed integer.
  if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
  return cx % width;
}`;
  assert.equal(wrap.text, addedPrefix + originalTail, 'only the admitted exact wrap addition');
  assert.equal(wrap.text.split(RELIEF_WRAP_FAST_PATH).length, 2, 'one exact guard in wrap function');
  const historical = anchor + '\n' + originalTail;
  return source.slice(0, wrap.start) + historical + source.slice(wrap.end);
}
const variants = [
  ['full', {}, '3d1e4e514089cc2e0c5b99b4e19dc226df65ff8a4c4087a3ab35cefa034b0f7d'],
  ['single', { reliefSourceCapability: 'single-point-v3' },
    '64281e0ce67bc4f64b09e70349df1d21eb2aa6a493ae7c09f2647d64732284b3'],
  ['fused', { reliefSourceCapability: 'single-point-v3', pointSampleFusion: true },
    'eda82bedf48ee09b832915e79e70affe7a26bb2dfa9ca8219d93573dc6b80c7e'],
].map(([name, options, hash]) => {
  const current = manifest.buildSpecularTransportWGSL(ray, { ...params, ...options });
  const graph = { ...current, files: { ...current.files } };
  for (const file of ['specular-expand.wgsl', 'specular-lighting.wgsl', 'specular-solar-lighting.wgsl']) {
    graph.files[file] = historicalPreWrapSource(current.files[file]);
  }
  const source = graph.files['specular-expand.wgsl'];
  assert.equal(createHash('sha256').update(source).digest('hex'), hash,
    `${name}: required original pre-wrap audited SHA; unexpected drift is not normalized`);
  return { name, hash, graph, current, source };
});
const fn = (source, name) => range(source, name).text;
const globals = '\nvar<private> reliefCounterSteps: u32;\nvar<private> reliefCounterRetries: u32;\nvar<private> reliefCounterClass: u32;\nvar<private> reliefCounterForeground: u32;\n';
const reset = '  reliefCounterSteps = 0u; reliefCounterRetries = 0u; reliefCounterClass = 0u; reliefCounterForeground = 0u;\n';
const foreground = '  reliefCounterForeground = select(0u, 1u, hit.t > 0.0);\n';
const publication = `  specularStageRecords[recordIndex].atmosphereDist = f32(reliefCounterForeground);
  specularStageRecords[recordIndex].pad = f32(reliefCounterSteps
    | (reliefCounterRetries << 11u) | (reliefCounterClass << 21u));\n`;
const ordinaryStore = '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));';
const diagnosticStore = `  let diagnostic = u32(specularStageRecords[recordIndex].pad);
  textureStore(fxTemp, pixel, vec4f(f32(diagnostic & 2047u),
    f32((diagnostic >> 11u) & 1023u), f32(diagnostic >> 21u),
    1.0 + select(0.0, specularStageRecords[recordIndex].atmosphereDist, diagnostic != 0u)));`;

function stripCounters(source) {
  assert.ok(source.endsWith(globals));
  return source.slice(0, -globals.length).replace(reset, '').replace(publication, '').replace(foreground, '')
    .replace(/^[ \t]*reliefCounter(?:Class = [1-6]|Steps \+= 1|Retries \+= 1)u;\r?\n/gm, '')
    .replace(' reliefCounterClass = 5u;', '');
}

test('historical pre-wrap fixtures change only the exact wrap function in three heavy files', () => {
  for (const { graph, current } of variants) {
    for (const [file, code] of Object.entries(current.files)) {
      const historical = graph.files[file];
      if (code === historical) {
        assert.ok(['specular-prepare.wgsl', 'specular-compose.wgsl'].includes(file));
      } else {
        const before = range(code, 'globalReliefWrapX');
        const after = range(historical, 'globalReliefWrapX');
        assert.equal(code.slice(0, before.start), historical.slice(0, after.start));
        assert.equal(code.slice(before.end), historical.slice(after.end));
        assert.doesNotMatch(after.text, /if \(width > 0\)/);
      }
    }
    const code = current.files['specular-expand.wgsl'];
    for (const bad of [code.replace(RELIEF_WRAP_FAST_PATH, ''),
      code.replace(RELIEF_WRAP_FAST_PATH, RELIEF_WRAP_FAST_PATH.repeat(2)),
      code.replace('if (next < width)', 'if (next <= width)'),
      code + '\n' + range(code, 'globalReliefWrapX').text]) {
      assert.throws(() => historicalPreWrapSource(bad));
    }
  }
});

test('historical full/single/fused instrumentation is reversible with only one scene-helper assignment', () => {
  assert.equal(new Set(variants.map(v => v.source)).size, 3);
  for (const { name, source, hash } of variants) {
    assert.equal(createHash('sha256').update(source).digest('hex'), hash, name);
    assert.doesNotThrow(() => assertAuditedSingleRayExpand(source));
    const counted = countedReliefExpand(source, range);
    assert.equal(stripCounters(counted), source, `${name}: entire original source recovered`);
    const root = fn(counted, rootName);
    assert.equal(root.replace(/^[ \t]*reliefCounter(?:Class = [1-6]|Steps \+= 1|Retries \+= 1)u;\r?\n/gm, '')
      .replace(' reliefCounterClass = 5u;', ''), fn(source, rootName));
    const names = [...source.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
    assert.deepEqual([...counted.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]), names);
    for (const helper of names.filter(n => ![rootName, 'specularMain', 'traceOpaqueSceneResult'].includes(n))) {
      assert.equal(fn(counted, helper), fn(source, helper), `${name}: ${helper}`);
    }
    const scene = fn(counted, 'traceOpaqueSceneResult');
    assert.equal(scene, fn(source, 'traceOpaqueSceneResult').replace(
      '  let bodyHit = intersectGravityBodyHit(ro, rd);',
      foreground + '  let bodyHit = intersectGravityBodyHit(ro, rd);'));
    assert.equal(counted.split(foreground).length, 2, 'exactly one observational foreground assignment');
    assert.equal(scene.replace(foreground, ''), fn(source, 'traceOpaqueSceneResult'));
    const entry = fn(counted, 'specularMain');
    assert.ok(entry.includes(reset + '  let h2 = traceScene(base.reflOrigin, base.reflDir);\n' + publication));
    assert.equal(entry.split('traceScene(').length, 2, 'one unchanged secondary ray');
    assert.ok(entry.indexOf(reset) > entry.indexOf('base.applyReflection < 0.5'));
    for (const [caller, call] of [
      ['traceScene', 'traceSceneEx(ro, rd, 0.0)'],
      ['traceSceneEx', 'traceSceneResult(ro, rd, skipRing)'],
      ['traceSceneResult', 'traceOpaqueSceneResult(ro, rd, skipRing)'],
      ['traceOpaqueSceneResult', 'intersectGravityBodyHit(ro, rd)'],
      ['intersectGravityBodyHit', 'intersectGlobalRelief(ro, rd, 0.01, 1.0e12)'],
      ['intersectGlobalRelief', 'intersectGlobalReliefDistance(ro, rd, minT, maxT)'],
    ]) assert.ok(fn(counted, caller).includes(call), `${name}: canonical ${caller} arguments`);
  }
});

test('foreground flag is reset per ray and alpha is one for class zero, one plus flag otherwise', () => {
  for (const { graph, source } of variants) {
    const counted = countedReliefExpand(source, range), entry = fn(counted, 'specularMain');
    assert.equal(entry.split('reliefCounterForeground = 0u;').length, 2);
    assert.equal(entry.split('.atmosphereDist = f32(reliefCounterForeground);').length, 2);
    assert.doesNotMatch(fn(counted, rootName), /reliefCounterForeground|\.atmosphereDist/);
    const meta = decode(countedReliefCapture(encode(fixture(graph)), range));
    const compose = fn(meta.manifest.stages[4].code, 'specularMain');
    assert.ok(compose.includes(diagnosticStore));
    const expression = compose.match(/1\.0 \+ select\(0\.0, (specularStageRecords\[recordIndex\]\.atmosphereDist), (diagnostic != 0u)\)/);
    assert.ok(expression, 'alpha gates stale/ordinary atmosphere distance when root was not called');
    const alpha = new Function('flag', 'diagnostic', `return ${expression[0]
      .replace(expression[1], 'flag').replace(expression[2], 'diagnostic !== 0')
      .replace('select(0.0, flag, diagnostic !== 0)', '(diagnostic !== 0 ? flag : 0.0)')};`);
    for (const ordinaryDistance of [-1, 0, 1, 100000]) assert.equal(alpha(ordinaryDistance, 0), 1);
    for (let kind = 1; kind <= 6; kind++) {
      for (const flag of [0, 1]) assert.equal(alpha(flag, kind << 21), 1 + flag);
    }
  }
});

test('counter sites preserve iteration/retry semantics and classify every root return', () => {
  for (const { name, source } of variants) {
    const counted = countedReliefExpand(source, range), root = fn(counted, rootName);
    assert.match(source, /const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;/);
    if (name === 'full') {
      assert.match(root, /let stepLimit = select\(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief\[0\] >= 3\.0\);/);
    } else assert.match(root, /let stepLimit = 1024;/);
    assert.match(root, /for \(var i = 0; i < stepLimit; i = i \+ 1\) \{\n    reliefCounterSteps \+= 1u;/);
    assert.equal(root.split('reliefCounterSteps += 1u;').length, 2);
    assert.equal(root.split('reliefCounterRetries += 1u;').length, 2);
    assert.match(root, /if \(!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1\.0/);
    assert.match(root, /reliefCounterRetries \+= 1u;\n      retryConservative = true;\n      continue;\n    }\n    retryConservative = false;/);
    assert.match(root, /reliefCounterClass = 1u;\n  let miss = -1\.0;/);
    assert.match(root, /reliefCounterClass = 2u;\n    return t;/);
    assert.match(root, /reliefCounterClass = 3u;\n      return tNext;/);
    assert.match(root, /reliefCounterClass = 4u;\n      return tHit;/);
    assert.match(root, /if \(tNext >= tExit - 1\.0e-12\) \{ reliefCounterClass = 5u; return miss; }/);
    assert.match(root, /reliefCounterClass = 6u;\n  return miss;\n}$/);
    assert.deepEqual([...root.matchAll(/reliefCounterClass = (\d+)u/g)].map(m => Number(m[1])), [1, 2, 3, 4, 5, 6]);
  }
  // The guard forbids adjacent retries; even a final-iteration retry fits 512.
  let retries = 0, retryConservative = false;
  for (let steps = 1; steps <= 1024; steps++) {
    if (!retryConservative) { retries++; retryConservative = true; }
    else retryConservative = false;
    assert.equal(retries, Math.ceil(steps / 2));
  }
  assert.equal(retries, 512);
});

test('all bounded counter tuples pack exactly into f32 and decode without overlapping fields', () => {
  const max = 1024 | (512 << 11) | (6 << 21);
  assert.ok(max < 2 ** 24);
  // Include unreachable tuples too, making this stronger than the retry bound.
  for (let steps = 0; steps <= 1024; steps++) {
    for (let retries = 0; retries <= 512; retries++) {
      for (let kind = 0; kind <= 6; kind++) {
        const packed = steps | (retries << 11) | (kind << 21);
        const stored = Math.fround(packed);
        if (stored !== packed || (stored & 2047) !== steps
          || ((stored >>> 11) & 1023) !== retries || (stored >>> 21) !== kind) {
          assert.fail(`Lossy counter pack: ${steps}/${retries}/${kind}`);
        }
      }
    }
  }
  // Every exported channel is an integer <= 1024, hence exactly representable
  // by rgba16float's 11 significant binary digits (including the hidden bit).
  assert.ok(1024 <= 2 ** 11 && 512 <= 2 ** 11 && 6 <= 2 ** 11);
});

const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
function fixture(graph = variants[0].graph) {
  return { schemaVersion: 1, kind: 'single-frame-specular-capture',
    transport: { plan: { recordStride: 384, tiles: [{ workgroupsX: 13, workgroupsY: 7 }] }, passGrouping: 'grouped' },
    validationErrors: [], inputs: [{ id: 'retained-input', parts: [{ offset: 0, length: 257 }] }],
    retainedSettings: { frame: 217, dispatch: [13, 7, 1] },
    manifest: { stages: ids.map((id, i) => ({ id, entryPoint: 'specularMain',
      code: graph.files[files[i]], workgroup: [8, 8, 1] })) } };
}
const payload = Buffer.from(Array.from({ length: 257 }, (_, i) => i & 255));
function encode(meta) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}
const decode = bytes => JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8)));

test('capture changes only Expand/Compose and adds exact original-byte provenance; payload/input immutable', () => {
  for (const { name, graph } of variants) {
    const meta = fixture(graph), input = encode(meta), original = Buffer.from(input);
    const output = countedReliefCapture(input, range), actual = decode(output);
    assert.deepEqual(input, original, name);
    assert.equal(output.subarray(0, 8).toString(), 'AIRSPC01');
    assert.equal(output.readUInt32LE(12), payload.length);
    assert.equal(output.length, 16 + output.readUInt32LE(8) + payload.length);
    assert.deepEqual(output.subarray(16 + output.readUInt32LE(8)), payload);
    assert.equal(actual.manifest.stages[1].code, countedReliefExpand(meta.manifest.stages[1].code, range));
    assert.equal(actual.manifest.stages[4].code,
      meta.manifest.stages[4].code.replace(ordinaryStore, diagnosticStore));
    assert.equal(actual.manifest.stages[4].code.replace(diagnosticStore, ordinaryStore), meta.manifest.stages[4].code);
    assert.deepEqual(actual.qaDiagnostic, { kind: 'dry-expand-relief-counts-v1',
      sourceSha256: createHash('sha256').update(original).digest('hex'),
      channels: ['steps', 'conservativeRetries', 'terminationClass', 'onePlusForegroundHit'],
      classes: ['notCalled', 'initialMiss', 'initialHit', 'toleranceHit', 'bracketHit', 'intervalExit', 'budgetExhausted'] });
    for (const i of [1, 4]) actual.manifest.stages[i].code = meta.manifest.stages[i].code;
    delete actual.qaDiagnostic;
    assert.deepEqual(actual, meta, 'all layouts, dispatch and resource metadata unchanged');
    assert.match(fn(graph.files[files[0]], 'specularMain'), /var continuation: SpecularCompactPixel;/);
    assert.match(fn(graph.files[files[0]], 'specularMain'), /specularStageRecords\[recordIndex\]\.pad = continuation\.pad;/);
    assert.doesNotMatch(fn(graph.files[files[0]], 'specularMain'), /continuation\.pad\s*=/);
    const changed = Buffer.from(input); changed[changed.length - 1] ^= 1;
    const changedOutput = countedReliefCapture(changed, range);
    assert.notEqual(decode(changedOutput).qaDiagnostic.sourceSha256, decode(output).qaDiagnostic.sourceSha256);
    assert.deepEqual(changedOutput.subarray(16 + changedOutput.readUInt32LE(8)), changed.subarray(16 + changed.readUInt32LE(8)));
    assert.throws(() => countedReliefCapture(output, range), /Canonical dry capture required/);
  }
});

for (const stage of [1, 2, 3, 4]) {
  test(`diagnostic scratch field rejects ordinary consumers in ${ids[stage]}`, () => {
    for (const access of ['.atmosphereDist', '. atmosphereDist', '.\natmosphereDist', '. /* field */ atmosphereDist']) {
      const meta = fixture();
      meta.manifest.stages[stage].code += `\nfn ordinaryConsumer() -> f32 { return specularStageRecords[0]${access}; }\n`;
      assert.throws(() => countedReliefCapture(encode(meta), range),
        stage === 1 ? /Diagnostic field has an ordinary consumer|Audited single-ray Expand source required/
          : /Diagnostic field has an ordinary consumer/, `${ids[stage]}: ${JSON.stringify(access)}`);
    }
  });
}

test('shared audited-source gate rejects all drift before range lookup', () => {
  for (const { source } of variants) {
    const helper = range(source, 'globalReliefNormal');
    const extra = helper.text.replace('{', '{\n let poison = intersectGlobalReliefDistance(pos, vec3f(0.0, 1.0, 0.0), 0.01, 1.0e12);');
    for (const changed of [null, '', source + '\n', source.replace('0.01, 1.0e12', '0.02, 1.0e12'),
      source.replace('i < stepLimit', 'i <= stepLimit'),
      source.slice(0, helper.start) + extra + source.slice(helper.end), countedReliefExpand(source, range)]) {
      assert.throws(() => assertAuditedSingleRayExpand(changed), /Audited single-ray Expand source required/);
      assert.throws(() => countedReliefExpand(changed, () => assert.fail('admission must precede extraction')),
        /Audited single-ray Expand source required/);
    }
  }
});

test('capture framing, metadata, stage order and changed publication anchors fail closed', () => {
  const bytes = encode(fixture());
  for (const input of [null, new Uint8Array(bytes), Buffer.alloc(15), Buffer.from(bytes).fill(0, 0, 8)]) {
    assert.throws(() => countedReliefCapture(input, range), /Capture framing/);
  }
  const oversized = Buffer.from(bytes); oversized.writeUInt32LE(16 * 1024 * 1024 + 1, 8);
  for (const input of [bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)]), oversized]) {
    assert.throws(() => countedReliefCapture(input, range), /Capture extent/);
  }
  for (const mutate of [
    m => { m.qaDiagnostic = { kind: 'other' }; }, m => { m.schemaVersion = 2; },
    m => { m.kind = 'other'; }, m => { m.transport.plan.recordStride = 1104; },
    m => { m.transport.passGrouping = 'separate'; }, m => { delete m.transport; },
    m => { m.validationErrors = ['poison']; }, m => { delete m.validationErrors; },
    m => { m.manifest.stages.pop(); }, m => { m.manifest.stages.reverse(); },
    m => { m.manifest.stages[1].entryPoint = 'other'; }, m => { m.manifest.stages = null; },
  ]) {
    const meta = fixture(); mutate(meta);
    assert.throws(() => countedReliefCapture(encode(meta), range), /Canonical dry capture required/);
  }
  const meta = fixture(); meta.manifest.stages[1].code += '\n// dependency drift';
  assert.throws(() => countedReliefCapture(encode(meta), range), /Audited single-ray Expand source required/);
  for (const replacement of ['', ordinaryStore + '\n' + ordinaryStore]) {
    const meta = fixture();
    meta.manifest.stages[4].code = meta.manifest.stages[4].code.replace(ordinaryStore, replacement);
    assert.throws(() => countedReliefCapture(encode(meta), range), /Counter anchor changed/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
for (const { name, source, graph } of variants) {
  test(`actual Naga validates counted ${name} Expand and Compose`, { skip: !validator || !existsSync(validator) }, () => {
    const meta = decode(countedReliefCapture(encode(fixture(graph)), range));
    for (const code of [countedReliefExpand(source, range), meta.manifest.stages[4].code]) {
      const result = spawnSync(validator, [], { input: code,
        encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
    }
  });
}
