import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { createOpticalTransportAov } from '../shaders/webgpu/optical-transport-aov.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
const range = h.builder.functionRange;
const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
const compose = role => { const r = graph.roles.find(r => r.id === role).graph; return r.files[r.manifest.stages.at(-1)]; };
const probes = Object.fromEntries(['specular', 'glossy'].map(role => [role, createOpticalTransportAov({ h, params, role })]));
const tail = '  return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);';
const capture = '  opticalAovReflection = reflColor;\n  opticalAovMixWeight = base.mixFactor * 0.9 * base.reflectionFade;\n';
const effective = '    opticalAovColors[u32(i)] = col;\n    opticalAovWeights[u32(i)] = w;\n';

test('both roles use canonical read-only source records, tile-local default full-resolution 512B packets and fixed six lanes', () => {
  for (const role of ['specular', 'glossy']) {
    const aov = probes[role], m = aov.manifest;
    assert.equal(aov.entryPoint, 'opticalTransportAovMain'); assert.equal(m.sampleStep, 1); assert.equal(m.sampleOffset, 0);
    assert.equal(m.probeStride, 512); assert.equal(m.rowsPerProbe, 32); assert.equal(m.pathLanes, 6); assert.equal(m.maxTileSize, 128);
    assert.equal(m.sourceRecordStride, role === 'specular' ? 384 : 1120);
    assert.equal(m.recordStride, m.sourceRecordStride);
    assert.equal(m.recordType, role === 'specular' ? 'SpecularCompactPixel' : 'GlossyDryPixel');
    assert.equal(m.maxOutputBytes, 8 * 1024 ** 2); assert.equal(aov.bytesForTile(128, 128), m.maxOutputBytes);
    assert.equal(aov.bytesForTile(13, 9), 13 * 9 * 512);
    assert.equal(m.sourceTileABI.bytes, 16); assert.equal(m.pathDistanceIsOpticalDepth, false); assert.equal(m.diagnosticOnly, true);
    assert.equal(m.stageClassValidOnlyWhenIsRoleOne, true);
    assert.deepEqual(m.rows[5], ['canonicalMixedRGB', 'canonicalPrimaryPackedFlags']);
    assert.deepEqual(m.rows[6], ['reflectionOrigin.xyz', 'primarySphereId']);
    assert.equal(m.secondarySphereIdCaptured, false); assert.equal(m.secondaryUvCaptured, false); assert.equal(m.fullHitExport, false);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(m[flag], false);
    const bindings = [...aov.code.matchAll(/@group\s*\(\s*([123])\s*\)\s*@binding\s*\(\s*(\d+)\s*\)/g)]
      .map(x => [Number(x[1]), Number(x[2])]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    assert.deepEqual(bindings, [[1, 15], [2, 0], [2, 1]]);
    assert.match(aov.code, new RegExp(`var<storage, read> ${role}StageRecords`));
    assert.doesNotMatch(aov.code, /textureStore\(|fn traceScene|fn traceCharacter|textureLoad\(gbufHit|@group\(3\)/);
    assert.doesNotMatch(aov.code, new RegExp(`${role}StageRecords\\[[^\\]]+\\][^;]*=(?!=)`));
  }
});

test('all noninstrumented reachable canonical functions remain exact and original graph/bank is unmodified', () => {
  const before = JSON.stringify(graph);
  for (const role of ['specular', 'glossy']) {
    const code = probes[role].code, canonical = compose(role);
    const names = [...code.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
    for (const name of names) {
      if (name === 'opticalTransportAovMain') continue;
      let actual = range(code, name).text;
      if (name === 'specularCompactMix' || name === 'glossyStageMix') actual = actual.replace(capture, '');
      if (name === 'glossyStageBlurColor') actual = actual.replace(effective, '');
      const expected = name === 'packHitFlags' ? range(h.ray.createRayProGBufferCommonWGSL(), name).text : range(canonical, name).text;
      assert.equal(actual, expected, `${role}/${name}`);
    }
    assert.doesNotMatch(code, new RegExp(`fn ${role}Main\\(`));
  }
  assert.equal(JSON.stringify(graph), before);
  assert.deepEqual(createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } }), graph);
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
});

test('original entry attributes are removed with the entry; only the probe is compute', () => {
  for (const role of ['specular', 'glossy']) {
    const original = compose(role), code = probes[role].code;
    const roleGraph = graph.roles.find(r => r.id === role).graph;
    const oldEntry = range(original, roleGraph.manifest.entryPoint).text;
    assert.ok(original.includes('@compute @workgroup_size(8, 8)\n' + oldEntry));
    assert.equal([...code.matchAll(/@compute\b/g)].length, 1);
    assert.equal([...code.matchAll(/@workgroup_size\b/g)].length, 1);
    assert.match(code, /@compute @workgroup_size\(8,8\)\s+fn opticalTransportAovMain\(/);
    assert.doesNotMatch(code, /@compute\s+@workgroup_size\([^)]*\)\s+fn (?:specularCompact|glossyStage)/);
  }
});

test('sampling steps 1/2/4/8 have exact offsets, bounded tile-local indexing and no view-sized output', () => {
  for (const sampleStep of [1, 2, 4, 8]) {
    const aov = createOpticalTransportAov({ h, params, role: 'specular', sampleStep });
    assert.equal(aov.manifest.sampleOffset, Math.floor(sampleStep / 2));
    assert.equal(aov.bytesForTile(13, 9), Math.ceil(13 / sampleStep) * Math.ceil(9 / sampleStep) * 512);
    assert.match(aov.code, /let outputIndex=\(gid\.y\*probeDims\.x\+gid\.x\)\*32u/);
    assert.ok(aov.code.includes(`let localPixel=gid.xy*${sampleStep}u+vec2u(${Math.floor(sampleStep / 2)}u)`));
    assert.doesNotMatch(aov.code, /glassTile\.origin%/);
    assert.doesNotMatch(aov.code, /outputIndex=.*size\.x/);
  }
  assert.equal(createOpticalTransportAov({ h, params, role: 'glossy', sampleStep: 8 }).bytesForTile(128, 128), 128 * 1024);
});

test('partial workgroups cannot clobber adjacent slots; odd-tile outside probes clear before record reads', () => {
  const aov = createOpticalTransportAov({ h, params, role: 'specular', sampleStep: 8 });
  const entry = range(aov.code, aov.entryPoint).text;
  const order = ['if(any(gid.xy>=probeDims))', 'let outputIndex=',
    'if(outputIndex>outputLength||outputLength-outputIndex<32u)', 'for(var row=0u;row<32u;row++)',
    'let localPixel=', 'if(any(localPixel>=glassTile.extent)||any(localPixel>=size-glassTile.origin))',
    'let recordIndex=', 'if(recordIndex>=arrayLength(&specularStageRecords))',
    'let status=specularStageRecords[recordIndex]'];
  let previous = -1;
  for (const seam of order) { const at = entry.indexOf(seam); assert.ok(at > previous, seam); previous = at; }
  // CPU boundary model for one 8x8 workgroup over ceil(13/8)*ceil(9/8)
  // slots. Two sampled rows fall outside the odd tile and must remain zero.
  const width = 13, height = 9, step = 8, columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const output = new Float32Array(columns * rows * 128 + 128).fill(99);
  let inputsRead = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    if (x >= columns || y >= rows) continue;
    const first = (y * columns + x) * 128; output.fill(0, first, first + 128);
    if (x * step + 4 >= width || y * step + 4 >= height) continue;
    inputsRead++; output[first] = 1;
  }
  assert.equal(inputsRead, 2);
  assert.equal(output[0], 1); assert.equal(output[128], 1);
  assert.ok(output.subarray(256, 512).every(v => v === 0));
  assert.ok(output.subarray(512).every(v => v === 99));
});

test('clear and subtraction-safe output bounds precede record access; inactive paths never read stale leaf data', () => {
  for (const role of ['specular', 'glossy']) {
    const entry = range(probes[role].code, 'opticalTransportAovMain').text;
    assert.match(entry, /outputIndex>outputLength\|\|outputLength-outputIndex<32u/);
    assert.ok(entry.indexOf('for(var row=0u;row<32u;row++)') < entry.indexOf(`arrayLength(&${role}StageRecords)`));
    assert.ok(entry.indexOf('if(status!=1.0)') < entry.indexOf(`let pixelRecord=${role}StageRecords`));
    assert.ok(entry.includes('if(!(rayCount>=0.0)||!(rayCount<=6.0)||floor(rayCount)!=rayCount)'));
    assert.match(entry, /var rayCount=0\.0/); assert.match(entry, /opticalAovMixWeight=0\.0/);
    assert.match(entry, /outputIndex\+5u\]=vec4f\(mixed,packHitFlags\(base\.primaryHit\)\)/);
    assert.match(entry, /outputIndex\+6u\]=vec4f\(base\.reflOrigin,base\.primaryHit\.sphereId\)/);
    assert.doesNotMatch(entry, /centerDistance/);
    const path = role === 'specular' ? 'let path = pixelRecord.leaf' : 'let path=pixelRecord.samples[i]';
    assert.ok(entry.indexOf('if(applied){', entry.indexOf('outputIndex+7u')) < entry.indexOf(path));
  }
});

test('local specular mix capture preserves return math and exposes actual reflection coefficient', () => {
  const fn = range(probes.specular.code, 'specularCompactMix').text;
  assert.ok(fn.endsWith(tail + '\n}'));
  const body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const');
  const evaluate = new Function('pixel', 'specularCompactReflectionColor', 'mix', `
    let opticalAovReflection=0, opticalAovMixWeight=0;
    const value=(()=>{${body}})();return {value,reflection:opticalAovReflection,weight:opticalAovMixWeight};`);
  const pixel = { base: { applyReflection: 1, baseColor: 2, mixFactor: .4, reflectionFade: .8 } };
  const result = evaluate(pixel, () => 10, (a, b, t) => a * (1 - t) + b * t);
  assert.equal(result.weight, .4 * .9 * .8); assert.equal(result.reflection, 10);
  assert.equal(result.value, 2 * (1 - result.weight) + 10 * result.weight);
  pixel.base.applyReflection = 0;
  assert.deepEqual(evaluate(pixel, () => { throw Error('must not read leaf'); }, () => 0), { value: 2, reflection: 0, weight: 0 });
});

test('Glossy captures actual distance/emission/bilateral adjusted colors and weights before unchanged reduction', () => {
  const fn = range(probes.glossy.code, 'glossyStageBlurColor').text;
  assert.ok(fn.includes(effective + '    acc = acc + col * w;'));
  const body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const');
  const run = new Function('pixel', 'u', 'glossySampleReflectionColor', 'vec3f', 'i32', 'u32', 'max', 'abs', 'smoothstep', `
    const opticalAovColors=Array(6).fill(0),opticalAovWeights=Array(6).fill(0);
    const value=(()=>{${body}})();return {value,colors:opticalAovColors,weights:opticalAovWeights};`);
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const pixel = { base: { reflOrigin: [0, 0, 0] }, rayCount: 3, centerHitDist: 10, centerIsEmissive: 0,
    samples: [{ hit: { t: 10, emission: 0 }, baseWeight: 1.4, color: 2 },
      { hit: { t: 19, emission: 0 }, baseWeight: .85, color: 4 }, { hit: { t: 12, emission: 1 }, baseWeight: .8, color: 8 }] };
  const r = run(pixel, { params0: { x: 20 } }, (_, sample) => sample.color, () => 0, Number, Number, Math.max, Math.abs, smooth);
  const col1 = 4 * (1 - smooth(14, 23, 19)), w1 = .85 * Math.max(.22, 1 - smooth(1.8, 12, 9));
  assert.ok(Math.abs(r.colors[1] - col1) < 1e-14); assert.ok(Math.abs(r.weights[1] - w1) < 1e-14);
  assert.equal(r.colors[0], 2); assert.equal(r.weights[0], 1.4); assert.equal(r.colors[2], 8); assert.equal(r.weights[2], .8);
  assert.deepEqual(r.colors.slice(3), [0, 0, 0]); assert.deepEqual(r.weights.slice(3), [0, 0, 0]);
  assert.ok(Math.abs(r.value - (2 * 1.4 + col1 * w1 + 8 * .8) / (1.4 + w1 + .8)) < 1e-14);
});

test('unsupported profiles, missing prerequisites, sample steps and tile byte sizes fail closed', () => {
  for (const role of [undefined, 'direct', 'glass', null]) assert.throws(() => createOpticalTransportAov({ h, params, role }));
  for (const sampleStep of [0, 3, 16, 1.5, null, '8']) assert.throws(() => createOpticalTransportAov({ h, params, role: 'specular', sampleStep }));
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred'])
    for (const value of [true, undefined, 0]) assert.throws(() => createOpticalTransportAov({ h, params: { ...params, [key]: value }, role: 'specular' }));
  for (const lineLighting of [undefined, null, 0, 'true']) assert.throws(() => createOpticalTransportAov({ h, params: { ...params, lineLighting }, role: 'glossy' }));
  for (const key of ['characterVisibility', 'opticalLensStateABI']) assert.throws(() => createOpticalTransportAov({ h: { ...h, [key]: null }, params, role: 'specular' }));
  for (const pair of [[0, 1], [129, 1], [1.5, 1], [1, null]]) assert.throws(() => probes.specular.bytesForTile(...pair));
});

test('local canonical mix/reduction seam drift rejects instead of silently duplicating policy', () => {
  for (const [role, name, before] of [['specular', 'specularCompactMix', tail], ['glossy', 'glossyStageBlurColor', '    acc = acc + col * w;']]) {
    const bad = { ...h, builder: { ...h.builder, functionRange: (source, functionName) => {
      const result = range(source, functionName);
      return functionName === name ? { ...result, text: result.text.replace(before, 'return vec3f(0.0);') } : result;
    } } };
    assert.throws(() => createOpticalTransportAov({ h: bad, params, role }), /seam drift/);
  }
});
