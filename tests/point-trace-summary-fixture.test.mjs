import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildPointTraceSummaryFixture } from '../tools/point-trace-summary-fixture.mjs';
import { appendPointTraceSummaries, installPointTraceSummary } from '../tools/candidates/point-trace-summary.mjs';

const fixture = buildPointTraceSummaryFixture();
const original = fixture.sources[0];

test('only canonical 4x4 reductions change; query loop and all bounds remain intact', () => {
  const candidate = installPointTraceSummary(original);
  const start = original.indexOf('  let data = u32(globalRelief[d + 2u]);\n  var dx =');
  const tail = original.indexOf('  // Bilinear derivatives', start);
  assert.equal(candidate.slice(0, start), original.slice(0, start));
  assert.equal(candidate.slice(candidate.indexOf('  // Bilinear derivatives', start)), original.slice(tail));
  assert.throws(() => installPointTraceSummary(candidate), /anchor/);
  assert.throws(() => installPointTraceSummary(original.replace('let deltaX = row.yzw - row.xyz;', 'let deltaX = row.xyz - row.yzw;')), /policy/);
  assert.throws(() => installPointTraceSummary(original + original), /anchor/);
  assert.match(candidate, /tableCount > available - offset/);
});

test('v3 table preserves the whole original packet except two reserved contract scalars', () => {
  for (const s of fixture.scenarios) {
    const packet = new Float32Array(s.packet), d = packet[15], offset = packet[d + 34];
    assert.equal(offset % 4, 0); assert.equal(packet[d + 35], 6);
    assert.ok(offset >= s.originalFloats);
    const plain = packet.slice(0, s.originalFloats); plain[d + 34] = plain[d + 35] = 0;
    assert.deepEqual(plain, new Float32Array(s.originalPacket));
    const before = plain.slice(), packed = appendPointTraceSummaries(plain);
    assert.deepEqual(plain, before); assert.deepEqual(packed, packet);
    assert.throws(() => appendPointTraceSummaries(packed), /contract|extent/);
  }
});

test('malformed packet contracts and extra/stale storage fail before appending', () => {
  const plain = new Float32Array(fixture.scenarios[0].originalPacket), d = plain[15];
  for (const [index,value] of [[15,-1],[d+2,d+41],[d+32,2],[d+33,4326],[d+34,1],[d+35,6],[d+36,0],[d+11,3],[d+15,NaN]]) {
    const p=plain.slice(); p[index]=value; assert.throws(()=>appendPointTraceSummaries(p), /Point|width/);
  }
  const extra=new Float32Array(plain.length+4);extra.set(plain);assert.throws(()=>appendPointTraceSummaries(extra),/extent/);
  const dual=plain.slice();dual[0]=4;dual[d+37]=d;assert.throws(()=>appendPointTraceSummaries(dual),/camera/);
});

test('v4 actor/camera descriptor locations do not move when summaries are appended', () => {
  const s = fixture.scenarios[0], plain = new Float32Array(s.packet.slice(0, s.originalFloats)), d = plain[15];
  plain[d + 34] = plain[d + 35] = 0;
  const c = plain.length, dual = new Float32Array(c + plain.length - d);
  dual.set(plain); dual.set(plain.subarray(d), c); dual[0] = 4;
  dual[d + 37] = c; dual[d + 38] = 16; dual[d + 39] = dual[6]; dual[c + 2] = c + 40;
  const packed = appendPointTraceSummaries(dual);
  assert.equal(packed[d + 37], c); assert.equal(packed[c + 2], c + 40);
  assert.ok(packed[d + 34] >= dual.length); assert.ok(packed[c + 34] > packed[d + 34]);
  for (const descriptor of [d, c]) { packed[descriptor + 34] = 0; packed[descriptor + 35] = 0; }
  assert.deepEqual(packed.slice(0, dual.length), dual);
});

test('harness uses exact root bits/step counts, actual summary loads and alternating GPU timestamps', () => {
  const html = readFileSync(new URL('./point-trace-summary-gpu.html', import.meta.url), 'utf8');
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const parsed = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: script, encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.match(html, /bits\[a\]!==bits\[b\]/);
  assert.match(html, /bits\[a\+1\]!==bits\[b\+1\]/);
  assert.match(html, /s\.summaryLoads>0/);
  assert.match(html, /trial%2\?\[1,0\]:\[0,1\]/);
  assert.match(html, /timestampWrites/);
  assert.match(html, /resource:\{buffer:i\?global:referenceGlobal\}/);
  assert.match(html, /new Float32Array\(scenario.originalPacket\)/);
  assert.match(html, /s\.staleTableDifferences>0/);
  assert.match(html, /s\.repairDifferences===0/);
  assert.match(html, /finally\{for\(const buffer of owned\)buffer.destroy\(\);device\?\.destroy\(\)/);
});

test('actual baseline and summary modules pass Naga', { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
  for (const source of fixture.sources) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: source, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
