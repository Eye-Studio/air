import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializeSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-source.mjs';
import { fuseSinglePointTraceSample } from '../shaders/webgpu/point-sample-fusion.mjs';
import { elideOpaquePointParent } from '../tools/candidates/point-parent-elision.mjs';
import { buildPointParentElisionProbe } from '../tools/point-parent-elision-source.mjs';

const { ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const original = fuseSinglePointTraceSample(
  specializeSinglePointReliefSource(ray.createGlobalReliefWGSL(), range), range);
const candidate = elideOpaquePointParent(original, range);
const probe = await buildPointParentElisionProbe();
const runtime = readFileSync(new URL('./point-parent-elision-gpu.mjs', import.meta.url), 'utf8');
const names = [...original.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const fn = (source, name) => range(source, name).text;
const counted = (text, name) => name === 'globalReliefSampleHeight'
  ? text.replace('{', '{\n  parentCalls++;') : text;
const namespace = text => text.replace(/\b[A-Za-z_]\w*\b/g,
  word => names.includes(word) ? 'candidate_' + word : word);

test('baseline preserves every actual specialized/fused function except parent counter insertion', () => {
  for (const name of names) assert.equal(fn(probe, name), counted(fn(original, name), name), name);
  assert.ok(probe.includes(original.slice(0, range(original, names[0]).start)),
    'retain original constants, structs, storage declaration and specialization receipts');
  assert.match(probe, /@group\(0\) @binding\(18\) var<storage, read> globalRelief: array<f32>/);
});

test('candidate clones the same root algorithm and all helpers; only two field bodies differ', () => {
  for (const name of names) {
    assert.equal(fn(probe, 'candidate_' + name), namespace(counted(fn(candidate, name), name)), name);
    if (!['globalReliefField', 'pointFusionField'].includes(name))
      assert.equal(fn(candidate, name), fn(original, name), `non-field policy ${name}`);
    else assert.notEqual(fn(candidate, name), fn(original, name), name);
  }
  assert.equal((probe.match(/parentCalls\+\+;/g) || []).length, 2);
  const intersections = ray.createRayIntersectionsWGSL();
  assert.equal(fn(probe, 'intersectGravityBodyShellRange'), fn(intersections, 'intersectGravityBodyShellRange'));
});

test('48-byte writer pairs exact roots/fields, independent counters and actual completion coverage', () => {
  assert.match(probe, /struct ProbeResult \{ roots:vec4u, fields:vec4u, coverage:vec4u \}/);
  const body = fn(probe, 'probe').replace(/\s+/g, '');
  for (const statement of [
    'if(gid.x>=arrayLength(&rays)){return;}',
    'parentCalls=0u;leta=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);letac=parentCalls;parentCalls=0u;',
    'letb=candidate_intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);letbc=parentCalls;parentCalls=0u;',
    'letf=globalReliefField(ray.origin.xyz);letfc=parentCalls;parentCalls=0u;letg=candidate_globalReliefField(ray.origin.xyz);',
    'results[gid.x].roots=vec4u(bitcast<u32>(a),bitcast<u32>(b),ac,bc);',
    'results[gid.x].fields=vec4u(bitcast<u32>(f),bitcast<u32>(g),fc,parentCalls);',
    'results[gid.x].coverage=vec4u(bitcast<u32>(globalReliefPointSample(ray.origin.xyz).y),0x50455031u,gid.x,1u);',
  ]) assert.ok(body.includes(statement), statement);
  assert.ok(body.indexOf('.coverage=') > body.indexOf('.fields='));
  assert.match(runtime, /new Uint32Array\(count \* stride\)\.fill\(0x7fc00001\)/);
  assert.match(runtime, /copyBufferToBuffer\(result, 0, read, 0, count \* resultBytes\)/);
  assert.match(runtime, /binding: 18, resource: \{ buffer: owner\.globalReliefBuffer \}/);
});

// Execute the runtime's actual validator, not a reimplementation of its policy.
const start = runtime.indexOf('    let hits = 0,');
const end = runtime.indexOf('    }\n    if (timestampCost)', start);
assert.ok(start >= 0 && end > start, 'runtime validator boundaries');
const validate = new Function('bits', 'const floats=new Float32Array(bits.buffer);'
  + 'const reuse=false,stride=12,count=bits.length/12,site="fixture",metadata={sha256:"fixture"},reports=[];'
  + runtime.slice(start, end) + ';return reports[0];');
function packet(weights = [1, 0.5, 0]) {
  const bits = new Uint32Array(weights.length * 12), floats = new Float32Array(bits.buffer);
  for (let i = 0; i < weights.length; i++) {
    const at = i * 12;
    floats[at] = floats[at + 1] = i === 1 ? -1 : 10;
    floats[at + 4] = floats[at + 5] = 20;
    bits[at + 2] = 2; bits[at + 3] = weights[i] === 1 ? 1 : 2;
    bits[at + 6] = 1; bits[at + 7] = Number(weights[i] !== 1);
    floats[at + 8] = weights[i];
    bits[at + 9] = 0x50455031; bits[at + 10] = i; bits[at + 11] = 1;
  }
  return bits;
}

test('runtime accepts a completed nonvacuous paired packet', () => {
  const report = validate(packet());
  assert.equal(report.fractionalWeights, 1);
  assert.equal(report.zeroWeights, 1);
  assert.equal(report.fieldElisions, 1);
  assert.equal(report.savedParentEvaluations, 1);
  assert.equal(report.hits, 2);
  assert.equal(report.misses, 1);
});

test('runtime rejects poison, bit mismatches, counters, completion and weight corruption', () => {
  for (let word = 0; word < 36; word++) {
    const bits = packet(); bits[word] = 0x7fc00001;
    assert.throws(() => validate(bits), `poison word ${word}`);
  }
  for (const [word, value] of [[1, 1], [5, 1], [3, 3], [6, 0], [7, 1],
    [19, 0], [31, 0], [9, 0], [22, 0], [35, 0]]) {
    const bits = packet(); bits[word] = value;
    assert.throws(() => validate(bits), `corrupt word ${word}`);
  }
  for (const weight of [NaN, Infinity, -0.01, 1.01]) {
    const bits = packet(); new Float32Array(bits.buffer)[20] = weight;
    assert.throws(() => validate(bits), `weight ${weight}`);
  }
});

test('runtime rejects missing zero/fractional/opaque coverage, no saving, all hits and all misses', () => {
  for (const weights of [[1, 0, 0], [1, 0.5, 0.5], [0, 0.5, 0]])
    assert.throws(() => validate(packet(weights)), `coverage ${weights}`);
  const noSaving = packet();
  for (let i = 0; i < 3; i++) noSaving[i * 12 + 3] = noSaving[i * 12 + 2];
  assert.throws(() => validate(noSaving));
  for (const root of [-1, 10]) {
    const bits = packet(), floats = new Float32Array(bits.buffer);
    for (let i = 0; i < 3; i++) floats[i * 12] = floats[i * 12 + 1] = root;
    assert.throws(() => validate(bits), `all roots ${root}`);
  }
});

test('actual generated paired module validates through Naga',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: probe, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
