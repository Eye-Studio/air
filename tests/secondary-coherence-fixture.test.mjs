import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import { createHash } from 'node:crypto';
import { orderSecondaryRays } from '../tools/secondary-ray-order.mjs';
import { secondaryCaptureGeometry, validateSecondaryCoherenceOrdering, secondaryCoherenceSources,
  buildSecondaryCoherenceFixture, stageSecondaryCoherenceFixture } from '../tools/stage-secondary-coherence-qa.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const header = await readFile(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
const builderSource = await readFile(new URL('../tools/stage-secondary-coherence-qa.mjs', import.meta.url), 'utf8');
const geometry = { cameraPosition: [0, 0, 0], bodyCenter: [-13, -2489498, -5864851],
  cameraHeight: 348.3086242675781, radius: 6371000 };

function uniforms() {
  const bytes = new Uint8Array(496), view = new DataView(bytes.buffer);
  for (const [at, values] of [[4, geometry.cameraPosition], [56, geometry.bodyCenter],
    [59, [geometry.cameraHeight]], [89, [geometry.radius]]]) {
    values.forEach((v, i) => view.setFloat32((at + i) * 4, v, true));
  }
  return bytes;
}

function orderedFixture() {
  const values = new Float32Array([0, 0, 0, 9, 0, 1, 0, 7,
    0, 0, 0, 8, 0, -1, 0, 6, 0, 0, 0, 5, 1, 0, 0, 4]);
  const original = new Uint8Array(values.buffer);
  return { original, ordered: orderSecondaryRays(original, geometry) };
}

test('capture geometry is read little-endian only after shared declaration/accessor ABI verification', () => {
  assert.deepEqual(secondaryCaptureGeometry(uniforms(), header), geometry);
  assert.throws(() => secondaryCaptureGeometry(new Uint8Array(492), header), /496/);
  for (const changed of [header.replace('camPosFov: vec4f,', ''),
    header.replace('u.bodyCenterRadius.w', 'u.bodyCenterRadius.x'),
    header.replace('return u.characterParams.y;', 'return u.characterParams.x;')]) {
    assert.throws(() => secondaryCaptureGeometry(uniforms(), changed), /ABI drift/);
  }
  const invalid = uniforms(); new DataView(invalid.buffer).setFloat32(59 * 4, NaN, true);
  assert.throws(() => secondaryCaptureGeometry(invalid, header), /geometry/);
});

test('permutation validator proves bijection, stable buckets and every record byte; serializes LE map', () => {
  const { original, ordered } = orderedFixture();
  const map = validateSecondaryCoherenceOrdering(original, ordered);
  assert.deepEqual([...ordered.newToOriginal], Array.from({ length: 3 }, (_, i) => map.readUInt32LE(i * 4)));
  assert.deepEqual([...original], [...new Uint8Array(new Float32Array([0, 0, 0, 9, 0, 1, 0, 7,
    0, 0, 0, 8, 0, -1, 0, 6, 0, 0, 0, 5, 1, 0, 0, 4]).buffer)]);
});

test('corrupt mappings, aliased bytes, modified padding and histogram cannot be accepted', () => {
  for (const mutate of [
    o => { o.newToOriginal[0] = o.newToOriginal[1]; },
    o => { o.newToOriginal[0] = 99; },
    o => { o.originalToNew[0] = 99; },
    o => { o.orderedBytes[15] ^= 1; },
    o => { o.bucketCounts[0]++; },
    o => { o.keys[0] = 32; },
    (o, original) => { o.orderedBytes = original; },
    o => { o.newToOriginal = o.newToOriginal.subarray(1); },
  ]) {
    const { original, ordered } = orderedFixture(); mutate(ordered, original);
    assert.throws(() => validateSecondaryCoherenceOrdering(original, ordered));
  }
});

const rootSource = `fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {
 return vec4f(pos,tangentSpeed);
}
@compute @workgroup_size(32) fn secondaryMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&secondaryRays)){return;}
 let t=intersectGlobalReliefDistance(ro,rd,0.01,1e12);
 secondaryResults[id.x]=SecondaryResult(vec4f(t,0.,0.,0.),vec4u(id.x,837891u,0u,0u));
}`;

function undoNumeric(source) {
  return source.replace('var<private> secondaryQueries:u32;\n', '')
    .replace('\n secondaryQueries++;', '').replace('\n secondaryQueries=0u;', '')
    .replace('0u,secondaryQueries)', '0u,0u)');
}

test('timing source only changes arm identity; numeric counts trace entries without changing root math', () => {
  const sources = secondaryCoherenceSources(rootSource);
  assert.equal(sources['control-timing.wgsl'], rootSource);
  assert.equal(sources['candidate-timing.wgsl'].replace('837891u,1u,0u', '837891u,0u,0u'), rootSource);
  assert.equal(undoNumeric(sources['control-numeric.wgsl']), rootSource);
  assert.equal(sources['candidate-numeric.wgsl'].replace('837891u,1u,secondaryQueries',
    '837891u,0u,secondaryQueries'), sources['control-numeric.wgsl']);
  assert.match(sources['control-numeric.wgsl'], /return;}\n secondaryQueries=0u;/);
  assert.doesNotMatch(sources['control-numeric.wgsl'], /<<|secondaryDomainPaths/);
  for (const source of [rootSource.replace('tangentSpeed: f32', 'tangentSpeed: f16'),
    rootSource.replace('837891u', '0u'), rootSource + rootSource, 'secondaryQueries;' + rootSource]) {
    assert.throws(() => secondaryCoherenceSources(source));
  }
});

test('source schema uses canonical helper only and stages standalone runner exclusively before manifest', async () => {
  assert.match(builderSource, /await buildSecondaryDomainFixture\(input\)/);
  assert.match(builderSource, /domain\.files\['canonical\.bin'\]/);
  assert.match(builderSource, /domain\.files\['canonical-timing\.wgsl'\]/);
  assert.doesNotMatch(builderSource, /domain\.files\['extended|point-root-invariant/);
  assert.match(builderSource, /schema: 2, kind: 'secondary-coherence'/);
  assert.match(builderSource, /allGeometryWordsExact: true, everyTimedDispatchChecked: true, minBatchMs: 2, maxCostRatio: 0\.85/);
  assert.match(builderSource, /captured-secondary-runner\.mjs/);
  assert.match(builderSource, /fixture\.files\['runner\.mjs'\] = sha\(runner\)/);
  assert.match(builderSource, /await mkdir\(destination\)/);
  assert.doesNotMatch(builderSource, /mkdir\(destination\s*,/);
  assert.match(builderSource, /Staging parent escapes host dist/);
  assert.match(builderSource, /flag: 'wx'/);
  await assert.rejects(stageSecondaryCoherenceFixture('relative', 'relative'), /Absolute/);
  await assert.rejects(stageSecondaryCoherenceFixture(import.meta.dirname, import.meta.dirname), /NEW private/);
});

test('explicit actual capture generates pinned canonical schema2 fixture and unchanged root sources', async t => {
  if (!process.env.AIR_SECONDARY_CAPTURE) return t.skip('Set AIR_SECONDARY_CAPTURE for authenticated actual input');
  const built = await buildSecondaryCoherenceFixture(process.env.AIR_SECONDARY_CAPTURE);
  const { files, fixture } = built;
  assert.equal(fixture.schema, 2); assert.equal(fixture.kind, 'secondary-coherence');
  assert.equal(fixture.count, 5052); assert.equal(fixture.strideWords, 8);
  assert.equal(fixture.marker, 837891); assert.equal(fixture.entryPoint, 'secondaryMain');
  assert.deepEqual(fixture.gate, { allGeometryWordsExact: true, everyTimedDispatchChecked: true, minBatchMs: 2, maxCostRatio: .85 });
  assert.deepEqual(fixture.uniformGeometry, geometry);
  assert.equal(fixture.changedCanonicalWords.length, 1);
  assert.equal(files['uniforms.bin'].length, 496);
  assert.equal(files['rays-control.bin'].length, 5052 * 32);
  assert.equal(files['new-to-original.bin'].length, 5052 * 4);
  assert.deepEqual(Object.keys(files).sort(), ['uniforms.bin', 'relief.bin', 'rays-control.bin',
    'rays-candidate.bin', 'new-to-original.bin', 'control-numeric.wgsl', 'candidate-numeric.wgsl',
    'control-timing.wgsl', 'candidate-timing.wgsl'].sort());
  for (const [name, bytes] of Object.entries(files)) assert.equal(sha(bytes), fixture.files[name], name);
  for (const [name, pin] of Object.entries(fixture.orderingPins)) assert.equal(sha(files[name]), pin);
  assert.equal(fixture.files['rays-control.bin'], fixture.capturePins['rays.bin']);
  assert.equal(fixture.files['uniforms.bin'], fixture.capturePins['uniforms.bin']);
  assert.equal(fixture.bucketHistogram.reduce((a, b) => a + b), 5052);
  assert.equal(files['candidate-timing.wgsl'].replace('837891u,1u,0u', '837891u,0u,0u'), files['control-timing.wgsl']);
  assert.equal(undoNumeric(files['control-numeric.wgsl']), files['control-timing.wgsl']);
  assert.doesNotMatch(files['control-timing.wgsl'], /secondaryQueries|secondaryDomainPaths|fineParentDomainTraceSample/);
  const temp=await realpath(await mkdtemp(path.join(tmpdir(),'air-coherence-qa-')));
  try {
    const host=path.join(temp,'dist');await mkdir(host);
    const destination=path.join(host,'tests','secondary-coherence-qa-test');
    const staged=await stageSecondaryCoherenceFixture(process.env.AIR_SECONDARY_CAPTURE,destination,{hostDist:host});
    assert.equal(sha(await readFile(path.join(destination,'runner.mjs'))),staged.files['runner.mjs']);
    const manifest=await readFile(path.join(destination,'fixture.json'));
    await assert.rejects(stageSecondaryCoherenceFixture(process.env.AIR_SECONDARY_CAPTURE,destination,{hostDist:host}),{code:'EEXIST'});
    assert.deepEqual(await readFile(path.join(destination,'fixture.json')),manifest);
    await assert.rejects(stageSecondaryCoherenceFixture(process.env.AIR_SECONDARY_CAPTURE,path.join(temp,'secondary-coherence-qa-escape'),{hostDist:host}),/NEW private/);
  } finally {
    assert.equal(path.dirname(temp),await realpath(tmpdir()));
    assert.ok(path.basename(temp).startsWith('air-coherence-qa-'));
    await rm(temp,{recursive:true,force:true});
  }
});
