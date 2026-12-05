import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializePointPairReliefSource as specializePair } from '../tools/candidates/point-pair-relief-source.mjs';
import { fusePointPairActorCoordinateReuse as fuseReuse } from '../tools/candidates/point-pair-actor-coordinate-reuse.mjs';

const { ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange, source = ray.createGlobalReliefWGSL();
const pair = specializePair(source, range), reuse = fuseReuse(pair, range);
const reuseMarker = '// pointPairActorCoordinateReuse:v4-narrow-actor-in-support\n';
const pairMarker = '// pointPairReliefSource:v3-v4-parent1\n';
const fn = (s, n) => range(s, n).text;

test('only trace gains guarded helpers; pair relief and solver functions stay byte-identical', () => {
  assert.ok(reuse.startsWith(reuseMarker + pairMarker));
  assert.notEqual(fn(reuse, 'globalReliefTraceSample'), fn(pair, 'globalReliefTraceSample'));
  for (const name of ['pointPairActorTraceDistance', 'pointPairActorLocalTrace']) {
    assert.ok(fn(reuse, name).startsWith(`fn ${name}(`));
  }
  for (const name of ['globalReliefField', 'intersectGlobalReliefDistance', 'intersectGlobalRelief',
    'globalReliefPointActorMask', 'globalReliefPointTraceDistance', 'globalReliefPointLocalTrace',
    'globalReliefHeaderOk', 'globalReliefParentVersion', 'globalReliefSampleHeight', 'globalReliefNormal']) {
    assert.equal(fn(reuse, name), fn(pair, name), name);
  }
});

test('v4 narrow branch reuses one actor frame/coordinate for trace distance and local trace', () => {
  const trace = fn(reuse, 'globalReliefTraceSample');
  assert.match(trace, /var distance: f32;/);
  assert.doesNotMatch(trace, /var distance = globalReliefPointTraceDistance\(d, pos\);\s*var localDescriptor/);
  assert.equal(trace.split('globalReliefPointTraceDistance(d, pos)').length - 1, 2,
    'v3 else and NaN-preserving fallback only');
  assert.match(trace, /let actorBroad = globalReliefPointDistanceAt\(d, pos\)/);
  assert.match(trace, /if \(actorBroad > 1\.0\) \{\s*distance = actorBroad;\s*\}/);
  assert.match(trace, /let pairReuseActorFrame = globalReliefPointFrameAt\(d\)/);
  assert.match(trace, /distance = pointPairActorTraceDistance\(pairReuseActorFrame, pairReuseActorCoordinate\)/);
  assert.match(trace, /pointPairActorLocalTrace\(d, pos, rd, min\(cameraDistance, abs\(field\) \/ rate \* length\(rd\)\), pairReuseActorFrame, pairReuseActorCoordinate\)/);
  assert.doesNotMatch(trace, /if \(distance <= 1\.0 && cameraDistance > 1\.0\) \{[^]*globalReliefPointLocalTrace\(d, pos, rd, min\(cameraDistance/);
  assert.equal(trace.split('globalReliefPointLocalTrace(d, pos, rd, min(cameraDistance').length, 1);
  assert.match(trace, /\} else \{\s*distance = globalReliefPointTraceDistance\(d, pos\);\s*\}/);
  assert.match(trace, /\} else \{\s*distance = globalReliefPointTraceDistance\(d, pos\);\s*\}\s*if \(distance > 1\.0\)/);
  assert.equal(fn(pair, 'globalReliefTraceSample').split('if (globalRelief[0] == 4.0)').length,
    trace.split('if (globalRelief[0] == 4.0)').length);
});

test('helpers are pinned extractions of canonical point distance and local trace', () => {
  assert.match(fn(reuse, 'pointPairActorTraceDistance'), /^fn pointPairActorTraceDistance\(frame: PointHeightFrame, coordinate: vec2f\)/);
  assert.doesNotMatch(fn(reuse, 'pointPairActorTraceDistance'), /globalReliefPointFrameAt\(d\)/);
  assert.match(fn(reuse, 'pointPairActorLocalTrace'), /^fn pointPairActorLocalTrace\(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, frame: PointHeightFrame, coordinate: vec2f\)/);
  assert.doesNotMatch(fn(reuse, 'pointPairActorLocalTrace'), /globalReliefPointFrameAt\(d\)/);
});

test('moat, camera selection, parent fallback and generic local trace calls remain canonical', () => {
  const trace = fn(reuse, 'globalReliefTraceSample');
  for (const text of ['globalReliefPointFrame()', 'globalRelief[d + 38u]',
    'localDescriptor = select(0u, camera, distance > 1.0 && cameraDistance <= 1.0 && separate)',
    'globalReliefPointLocalTrace(localDescriptor, pos, rd, abs(field) / rate * length(rd))',
    'globalReliefPointTraceDistance(camera, pos)']) {
    assert.equal(trace.split(text).length, 2, text);
  }
});

test('drift, duplicate fusion and bad inputs fail closed; module stays pure tools', () => {
  for (const name of ['globalReliefTraceSample', 'globalReliefPointTraceDistance', 'globalReliefPointLocalTrace']) {
    const text = fn(pair, name);
    assert.throws(() => fuseReuse(pair.replace(text, text.replace('{', '{\n// drift')), range), /drift/);
  }
  assert.throws(() => fuseReuse(reuse, range), TypeError);
  assert.throws(() => fuseReuse(source, range), TypeError);
  assert.throws(() => fuseReuse(pair, null), TypeError);
  assert.doesNotMatch(readFileSync(new URL('../tools/candidates/point-pair-actor-coordinate-reuse.mjs', import.meta.url), 'utf8'),
    /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});