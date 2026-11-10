import assert from 'node:assert/strict';

export const SEGMENT_BODY_IDS = Object.freeze(['directSkyViewBody','directSkySunBody',
  'directShadowBody','directSunShadowBody','directSolarAirBody']);
const entry = '  if (directLocalSegmentEnabled && tEnter >= directLocalSegmentEnd) { return miss; }\n';
const step = '    if (directLocalSegmentEnabled && tNext >= directLocalSegmentEnd) { return miss; }\n';
const main = `  directLocalSegmentEnabled = directStageRecords[recordIndex].skyActive == 2u;
  directLocalSegmentEnd = 1.0e12;
  if (directLocalSegmentEnabled) {
    directLocalSegmentEnd = directLocalLoad(recordIndex, lane).distance - 0.02;
  }
`;
const declarations = '\nvar<private> directLocalSegmentEnabled:bool;\nvar<private> directLocalSegmentEnd:f32;\n';
export function stripLocalSegmentInserts(source) {
  assert.ok(source.includes(entry + '  let rdLen = length(rd);'));
  assert.ok(source.includes('    if (tNext >= tExit - 1.0e-12) { return miss; }\n' + step + '    t = tNext;'));
  assert.ok(source.includes(main + '  let root = intersectGravityBody(origin, direction);'));
  assert.ok(source.endsWith(declarations));
  for (const insertion of [entry,step,main,declarations]) {
    assert.equal(source.split(insertion).length,2); source = source.replace(insertion,'');
  }
  assert.doesNotMatch(source,/\bdirectLocalSegment\w*\b/);
  return source;
}

function functionText(source, name) {
  const start = source.indexOf('fn ' + name + '('); assert.ok(start >= 0);
  let end = source.indexOf('{',start) + 1, depth = 1;
  for (;depth && end < source.length;end++) {
    if (source[end] === '{') depth++; else if (source[end] === '}') depth--;
  }
  assert.equal(depth,0); return source.slice(start,end);
}

export function verifyLocalSegmentProbe(get, referenceBody, candidateBody) {
  const referenceCode = get('segment-probe-reference.wgsl').toString();
  const candidateCode = get('segment-probe-candidate.wgsl').toString();
  const referenceMain = functionText(referenceCode,'directMain');
  assert.equal(functionText(candidateCode,'directMain'),referenceMain);
  assert.ok(referenceCode.endsWith(declarations));
  assert.equal(referenceCode.slice(0,-declarations.length).replace(referenceMain,functionText(referenceBody,'directMain')),referenceBody);
  assert.equal(candidateCode.replace(referenceMain,functionText(candidateBody,'directMain')),candidateBody);
  assert.equal((referenceMain.match(/\bintersectGravityBody\(/g)||[]).length,1,'One heavy root call per shader');
  assert.ok(referenceMain.includes('directLocalSegmentEnabled = directStageRecords[index].skyActive == 2u;'));
  assert.ok(referenceMain.includes('directLocalSegmentEnd = directStageRecords[index].skyQueries[0].root;'));
  assert.ok(referenceMain.includes('directStageRecords[index].color = vec3f(root);'));
  const a = get('segment-reference.bin'),b = get('segment-candidate.bin'),control = get('segment-control.bin');
  const input = get('segment-input.bin'),expanded = get('segment-expanded-input.bin');
  assert.equal(a.length,2048*464); assert.equal(input.length,a.length);
  assert.equal(b.length,a.length*13); assert.equal(control.length,b.length); assert.equal(expanded.length,b.length);
  const numbers = [.014999,.015,.015001,.02,.04,.1,1,10,100,1e4].map(Math.fround);
  let blocked = 0, shortened = 0, misses = 0;
  for (let n = 0;n < 2048;n++) {
    const start = n*464;
    const direction = [0,1,2].map(k => input.readFloatLE(start+64+k*4));
    const origin = [0,1,2].map(k => input.readFloatLE(start+48+k*4));
    assert.ok([...direction,...origin].every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...direction)-1)<1e-6);
    const root = a.readFloatLE(start),rootBits = a.readUInt32LE(start);
    const adjacent = Buffer.alloc(8);
    if (root>0) { adjacent.writeUInt32LE(rootBits-1,0); adjacent.writeUInt32LE(rootBits+1,4); }
    const ends = [...numbers,root>0?adjacent.readFloatLE(0):1,root,root>0?adjacent.readFloatLE(4):1];
    for (let i = 0;i < 13;i++) {
      const at = (n*13+i)*464,end = ends[i],limited = b.readFloatLE(at);
      assert.ok([root,end,limited].every(Number.isFinite));
      for (const bytes of [expanded,b,control]) {
        assert.equal(bytes.readFloatLE(at+60),end);
        assert.deepEqual(bytes.subarray(at+48,at+60),input.subarray(start+48,start+60));
        assert.deepEqual(bytes.subarray(at+64,at+76),input.subarray(start+64,start+76));
      }
      assert.equal(expanded.readUInt32LE(at+28),2); assert.equal(b.readUInt32LE(at+28),2);
      assert.equal(control.readUInt32LE(at+28),0);
      assert.equal(control.readUInt32LE(at),rootBits,'Unbounded control ignores finite cutoff');
      const expected = root>Math.fround(.015)&&root<end;
      const actual = limited>Math.fround(.015)&&limited<end;
      assert.equal(actual,expected,'Finite light blocking decision');
      if (expected) { blocked++; assert.equal(b.readUInt32LE(at),rootBits); }
      if (root!==limited) shortened++; if (root<0) misses++;
    }
  }
  assert.ok(blocked>100&&shortened>100&&misses>100);
  const report = JSON.parse(get('segment-probe.json'));
  assert.deepEqual([report.width,report.height,report.tests,report.blocked,report.shortened,report.misses],
    [64,32,26624,blocked,shortened,misses]);
  return {tests:26624,blocked,shortened,misses,scope:report.scope};
}
