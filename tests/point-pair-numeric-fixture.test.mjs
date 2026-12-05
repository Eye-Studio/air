import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { stagePointPairNumeric } from '../tools/stage-point-pair-numeric.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { pointFieldFrameCoordinate } from '../engine/terrain/point-height-field.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function floats(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: bytes.length / 4 }, (_, i) => view.getFloat32(i * 4, true));
}
function header(text, packet) {
  const body = text.slice(text.indexOf('{') + 1, -1).replaceAll('&globalRelief', 'globalRelief').replace(/\b(\d+)u\b/g, '$1');
  return new Function('globalRelief', 'globalReliefIndexOk', 'arrayLength', 'floor', 'abs', 'u32', 'f32',
    'GLOBAL_RELIEF_HDR', 'GLOBAL_RELIEF_MAX_W', 'GLOBAL_RELIEF_MAX_H', body)(packet,
    i => i >= 0 && i < packet.length, p => p.length, Math.floor, Math.abs, Math.trunc, Math.fround, 16, 4320, 2160);
}
const smooth = value => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };
function cameraContribution(packet, pos) {
  const d = packet[15], c = packet[d + 37];
  const actor = pointFieldFrameCoordinate(packet.slice(d + 4, d + 36), pos);
  const coordinate = pointFieldFrameCoordinate(packet.slice(c + 4, c + 36), pos);
  if (!actor || !coordinate) return 0;
  const [x, y] = coordinate, width = packet[c + 11], height = packet[c + 15];
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return 0;
  const ix = Math.floor(x), iy = Math.floor(y), bx = Math.min(ix + 1, width - 1), by = Math.min(iy + 1, height - 1);
  const at = (a, b) => packet[packet[c + 2] + b * width + a];
  const mix = (a, b, t) => a + (b - a) * t;
  const h = mix(mix(at(ix, iy), at(bx, iy), x - ix), mix(at(ix, by), at(bx, by), x - ix), y - iy);
  const weight = smooth(Math.min(x, width - 1 - x) / packet[c + 19])
    * smooth(Math.min(y, height - 1 - y) / packet[c + 19]);
  const outside = Math.hypot(Math.max(-actor[0], actor[0] - packet[d + 11] + 1, 0),
    Math.max(-actor[1], actor[1] - packet[d + 15] + 1, 0));
  return (h - 100) * weight * smooth(outside / packet[d + 38]);
}

test('stages three real-API synthetic packets and eight bounded buffer-executor fixtures', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'air-point-pair-'));
  t.after(() => rm(dir, { recursive: true, force: true })); // Only the freshly created temp directory.
  const receipt = await stagePointPairNumeric(dir);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'receipt.json'), 'utf8')), receipt);
  assert.equal(receipt.count, 510); assert.equal(receipt.fixtureCount, 8);
  assert.deepEqual(receipt.scenarios.map(s => s.version), [3, 4, 4]);
  assert.deepEqual(receipt.scenarios.map(s => s.count), [116, 197, 197]);
  assert.match(receipt.scope, /SYNTHETIC/); assert.match(receipt.scope, /not authentic captured rays/);
  const { builder, ray } = await loadRayTransport('specular'), range = builder.functionRange;
  const canonicalHeader = range(ray.createGlobalReliefWGSL(), 'globalReliefHeaderOk').text;
  for (const scenario of receipt.scenarios) {
    const packetBytes = await readFile(join(dir, scenario.files.relief)), packet = floats(packetBytes);
    assert.equal(sha(packetBytes), scenario.inputSHA256.relief);
    assert.ok(packet.every(Number.isFinite)); assert.equal(packet[0], scenario.version);
    assert.equal(packet[2], 16); assert.equal(packet[3], 8); assert.equal(packet[9], 0);
    assert.equal(packet.length, scenario.packetFloats + 16); assert.equal(header(canonicalHeader, packet), true);
    const d = packet[15], c = packet[d + 37];
    assert.equal(packet[d], 1); assert.equal(packet[d + 1], 0);
    assert.deepEqual([packet[d + 11], packet[d + 15]], [9, 7]);
    if (scenario.version === 4) {
      assert.deepEqual([packet[c + 11], packet[c + 15]], [65, 49]);
      assert.equal(c, d + 40 + 9 * 7); assert.equal(packet[c + 2], c + 40);
      assert.equal(packet[c + 1], 0);
      const controlBytes = await readFile(join(dir, scenario.controlFile)), control = floats(controlBytes);
      assert.equal(header(canonicalHeader, control), true);
      const start = packet[c + 2], end = start + 65 * 49;
      assert.deepEqual(control.slice(0, start), packet.slice(0, start));
      assert.deepEqual(control.slice(end), packet.slice(end));
      assert.ok(control.slice(start, end).every(v => v === 0));
      assert.ok(packet.slice(start, end).every(v => v > 450));
      const poison = packet.slice(); poison[c + 32] = 0;
      assert.equal(header(canonicalHeader, poison), false);
      const separation = Math.hypot(...[0, 1, 2].map(i => packet[d + 4 + i] - packet[c + 4 + i]));
      const moat = 6371000 * packet[d + 38] * (1 / packet[d + 22] + 1 / Math.abs(packet[d + 23])) + 8;
      assert.equal(separation > packet[d + 36] + packet[c + 36] + moat, scenario.name === 'v4-separated');
    }
    const casesBytes = await readFile(join(dir, scenario.files.cases)), cases = floats(casesBytes);
    assert.equal(sha(casesBytes), scenario.inputSHA256.cases);
    assert.equal(cases.length, scenario.count * 8); assert.ok(cases.every(Number.isFinite));
    assert.ok(scenario.labels.some(l => l.region === 'actor-moat-x'));
    assert.ok(scenario.labels.some(l => l.region === 'global-seam-pole' && Math.abs(l.lat) === 90));
    for (let i = 0; i < scenario.count; i++) {
      assert.equal(scenario.labels[i].index, i); assert.equal(cases[i * 8 + 3], 1);
      assert.deepEqual([...cases.slice(i * 8 + 4, i * 8 + 8)], [0, 0, 0, 0]);
      assert.ok(scenario.labels[i].height >= 150);
    }
    if (scenario.version === 4) {
      const control = floats(await readFile(join(dir, scenario.controlFile)));
      const differences = scenario.labels.filter((_, i) => {
        const pos = [...cases.slice(i * 8, i * 8 + 3)];
        return Math.abs(cameraContribution(packet, pos) - cameraContribution(control, pos)) > 1;
      }).length;
      // CPU control-sensitivity check only. Coordinator must still require actual GPU field differences.
      assert.ok(differences > 0, `${scenario.name}: camera-zero field control must discriminate`);
    }
    const cameraBytes = await readFile(join(dir, scenario.files.camera));
    assert.equal(cameraBytes.length, 16); assert.equal(sha(cameraBytes), scenario.inputSHA256.camera);
    assert.equal(floats(cameraBytes)[3], 1000);
    for (const [arm, file] of Object.entries(scenario.fixtures)) {
      const fixture = JSON.parse(await readFile(join(dir, file), 'utf8'));
      assert.equal(fixture.schema, 1); assert.equal(fixture.entryPoint, 'pointPairNumericMain');
      assert.equal(fixture.code.length < 2 * 1024 * 1024, true);
      assert.deepEqual(fixture.dispatch, [Math.ceil(scenario.count / 32), 1, 1]);
      assert.equal(fixture.outputBytes, scenario.count * 64);
      assert.deepEqual(fixture.completion, { strideWords: 16, offsetWords: 15, value: 0x70707231 });
      assert.notEqual(fixture.completion.value, 0xa5a5a5a5);
      assert.deepEqual(fixture.groups, [[{ binding: 0, buffer: 'cases' }, { binding: 1, buffer: 'result' },
        { binding: 2, buffer: 'camera' }, { binding: 18, buffer: 'relief' }]]);
      const result = fixture.buffers.find(b => b.id === 'result');
      assert.deepEqual(result, { id: 'result', size: scenario.count * 64, kind: 'storage' }); // Executor independently poisons size-only output/readback.
      assert.equal(sha(fixture.code), receipt.codeSHA256[arm === 'original' ? 'original' : 'candidate']);
      assert.equal(header(range(fixture.code, 'globalReliefHeaderOk').text, packet), true);
      assert.match(fixture.code, /if\(id.x>=arrayLength\(&cases\)\)\{return;\}/);
      assert.match(fixture.code, /vec4f\(globalReliefField\(pos\),trace.xyz\)/);
      assert.match(fixture.code, /vec4f\(trace.w,globalReliefNormal\(pos\)\)/);
      assert.match(fixture.code, /intersectGlobalRelief\(pos,rd,.01,40000.\)/);
      assert.match(fixture.code, /vec4u\(select\(0u,1u,globalReliefHeaderOk\(\)\),id.x,0u,0x70707231u\)/);
    }
  }
  assert.equal((await readdir(dir)).filter(n => n.endsWith('.json')).length, 9);
  t.diagnostic(`Staged ${receipt.count} synthetic inputs, ${receipt.fixtureCount} fixtures; Naga=${receipt.nagaValidated}`);
});

test('destination validation fails before staging', async () => {
  for (const value of [null, undefined, '', '   ', 42]) await assert.rejects(stagePointPairNumeric(value), TypeError);
});

test('optional actor-coordinate-reuse candidate mode swaps only candidate shader hash', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'air-point-pair-reuse-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const base = await stagePointPairNumeric(join(dir, 'base'));
  const reuse = await stagePointPairNumeric(join(dir, 'reuse'), { candidateMode: 'actor-coordinate-reuse' });
  assert.equal(base.count, reuse.count);
  assert.equal(base.fixtureCount, reuse.fixtureCount);
  assert.equal(reuse.candidateMode, 'actor-coordinate-reuse');
  assert.equal(base.candidateMode, 'relief-source');
  assert.equal(reuse.codeSHA256.original, base.codeSHA256.candidate);
  assert.notEqual(reuse.codeSHA256.candidate, base.codeSHA256.candidate);
  assert.notEqual(reuse.codeSHA256.original, base.codeSHA256.original);
  assert.match(reuse.codeSHA256.candidate, /^[a-f0-9]{64}$/);
  for (const scenario of base.scenarios) {
    const other = reuse.scenarios.find(s => s.name === scenario.name);
    assert.deepEqual(other.inputSHA256, scenario.inputSHA256);
    assert.deepEqual(other.labels, scenario.labels);
  }
});
