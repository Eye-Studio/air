import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { readPrimarySourcePacket, inspectPrimaryRelief } from '../tools/primary-source-packet.mjs';
import { preparePointViewSource } from '../engine/terrain/point-view-qualification.mjs';
import { buildPointViewQualificationFixture, verifyPointViewQualificationGpu } from '../tools/point-view-qualification-fixture.mjs';
const packet = readPrimarySourcePacket(gunzipSync(await readFile(new URL('../docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz', import.meta.url))));
const { logical: p } = inspectPrimaryRelief(packet), d = p[15];
const template = p.slice(d + 4, d + 36), samples = p.slice(p[d + 2], p[d + 2] + template[7] * template[11]);
const uniforms = packet.metadata.view.uniforms;
const generation = 'captured-' + packet.sha256;
const phases = [0, 1, 2, 3, 4];
const make = options => preparePointViewSource({ frame: template, samples, generation, ...options });
const prepare = (source, options = {}) => source.prepareView({ frame: template, uniforms,
  plannerOptions: { coveragePhases: phases }, ...options });
const input = (options = {}) => ({ frame: template, uniforms, generation, ...options });

test('source index builds once while views are replaced, own bytes survive caller detachment', () => {
  const ownFrame = template.slice(), ownSamples = samples.slice();
  const source = make({ frame: ownFrame, samples: ownSamples });
  structuredClone(ownSamples.buffer, { transfer: [ownSamples.buffer] }); ownFrame.fill(0);
  for (let i = 0; i < 12; i++) {
    const moved = uniforms.slice(); moved[4] = Math.fround(i * .05); moved[7] = Math.fround(uniforms[7] + i * .01);
    const record = prepare(source, { uniforms: moved });
    assert.equal(record.plan.qualifiedPixels, 440492); assert.equal(source.matchesPrepared(record, input({ uniforms: moved })), true);
    record.close(); assert.equal(source.matchesPrepared(record, input({ uniforms: moved })), false);
  }
  assert.equal(source.indexBytes, 196608);
  assert.equal(source.byteLength, samples.byteLength + 196608 + template.byteLength);
  assert.deepEqual(source.status(), { generation, closed: false, indexBuilds: 1, createdViews: 12, activeViews: 0, byteLength: source.byteLength });
  source.close(); assert.equal(source.status().closed, true);
});
test('AA phases reuse one immutable plan, but input/source/frame mismatches fail closed', () => {
  const source = make(), record = prepare(source);
  const firstPacket = source.packPrepared(record, input());
  assert.equal(firstPacket.data.length, 3104); firstPacket.data.fill(0);
  assert.equal(new DataView(source.packPrepared(record, input()).data.buffer).getUint32(0, true), 0x50565731);
  assert.ok(Object.isFrozen(record.plan)); assert.ok(Object.isFrozen(record.plan.leaves[0].result.directionBounds[0]));
  assert.throws(() => { record.plan.leaves[0].result.sourceHeight[0] = 99; }, TypeError);
  for (const phase of phases) {
    const values = uniforms.slice(); values[107] = phase;
    assert.equal(source.matchesPrepared(record, input({ uniforms: values })), true);
  }
  for (const word of [0, 1, 2, 4, 7, 56, 59, 72, 80, 89, 119]) {
    const values = uniforms.slice(); values[word] += Math.max(.125, Math.abs(values[word]) * 1e-6);
    assert.equal(source.matchesPrepared(record, input({ uniforms: values })), false, 'word ' + word);
  }
  const values = uniforms.slice(); values[107] = 5;
  assert.equal(source.matchesPrepared(record, input({ uniforms: values })), false);
  const sameF32 = uniforms.slice(); sameF32[89] += .125;
  assert.equal(source.matchesPrepared(record, input({ uniforms: sameF32 })), true, 'same uploaded f32 radius');
  assert.equal(source.matchesPrepared(record, input({ generation: 'other' })), false);
  const frame = template.slice(); frame[0] += .25;
  assert.equal(source.matchesPrepared(record, input({ frame })), false);
  const other = make(); assert.equal(other.matchesPrepared(record, input()), false);
  source.close(); assert.equal(source.matchesPrepared(record, input()), false);
  assert.equal(source.packPrepared(record, input()), null);
  assert.throws(() => source.prepareView({ uniforms }), /closed/); other.close();
});
test('only rebase anchors may change within one source; capacity and failed preparation retire correctly', () => {
  const source = make({ maxActiveViews: 1 });
  const record = prepare(source);
  assert.throws(() => prepare(source), /active-view budget/); record.close();
  const frame = template.slice(); frame[0] += 10;
  const rebased = source.prepareView({ frame, uniforms });
  assert.equal(source.matchesPrepared(rebased, input({ frame })), true); rebased.close();
  frame[4] += .1;
  assert.throws(() => source.prepareView({ frame, uniforms }), /frame identity/);
  const bad = uniforms.slice(); bad[107] = 1;
  assert.throws(() => source.prepareView({ frame: template, uniforms: bad }), /selected coverage phase/);
  assert.equal(source.status().activeViews, 0);
  assert.throws(() => make({ maxBytes: samples.byteLength + 196608 + template.byteLength - 1 }), /budget/);
  const last = prepare(source); source.close(); source.close(); last.close();
  assert.equal(source.status().activeViews, 0); assert.equal(source.matchesPrepared(last, input()), false);
});
test('all-five-phase GPU direction containment completes and omitted-leaf control still rejects', async () => {
  for (const omitted of [false, true]) {
    const built = await buildPointViewQualificationFixture({ coveragePhases: phases, omitLeaf: omitted });
    const name = omitted ? 'omitted' : 'positive';
    const report = JSON.parse(await readFile(new URL('../docs/evidence/point-view-owner-aa-2026-11-03/' + name + '/report.json', import.meta.url), 'utf8'));
    assert.equal(report.completionRecords, 34414);
    const result = verifyPointViewQualificationGpu(report, built);
    assert.equal(result.ok, !omitted); assert.equal(result.counted, 2202460); assert.equal(result.violations, 0);
    assert.equal(result.unknown, omitted ? 551600 : 0);
  }
});
