import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {composedReliefFixture} from '../tools/composed-relief-probe.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const raw=n=>e.blob(e.archive.cases.attribution.files['probe/'+n]);
const bytes=raw('global-relief.bin'),packet=()=>new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
const fixture=composedReliefFixture(raw('query-uniforms-sun-0-horizon.bin'),raw('query-samples-sun-0-horizon.bin'),bytes);

test('actual v4 composition connects every component and distinguishes interior/exterior signed bounds',()=>{
  assert.equal(fixture.contexts.length,2461);
  const supported=fixture.contexts.filter(c=>c.bound.status==='bounded');assert.ok(supported.length>0);
  assert.ok(fixture.contexts.some(c=>c.bound.status==='unknown'));
  for(const c of supported){
    const b=c.bound;assert.equal(b.gpuCertified,false);assert.ok(b.nodesVisited>0);
    assert.ok(Object.isFrozen(b)&&Object.isFrozen(b.field)&&Object.isFrozen(b.height));
    assert.ok(b.actor.compositionAdmissible&&b.camera.compositionAdmissible);
  }
  assert.ok(fixture.contexts.find(c=>c.name==='inside-control').bound.field.max<-1000);
  assert.ok(fixture.contexts.find(c=>c.name==='outside-control').bound.field.min>1000);
});

test('composed snapshots do not depend on later packet or caller-array mutation',()=>{
  const p=packet(),model=buildComposedReliefEnvelope(p),c=fixture.contexts.find(c=>c.bound.status==='bounded');
  const args={...c,origin:[...c.origin],direction:[...c.direction]},before=model.querySegment(args);
  p.fill(0);assert.deepEqual(model.querySegment(args),before);
  args.origin[0]=Math.fround(args.origin[0]+100);model.querySegment(args);assert.deepEqual(model.querySegment(c),before);
  assert.throws(()=>{before.field.min=-Infinity;},TypeError);
});

test('invalid producer moat rejects and unsupported segment remains unknown without field/miss',()=>{
  const p=packet();p[p[15]+38]=0;assert.throws(()=>buildComposedReliefEnvelope(p),/moat/);
  const c=fixture.contexts.find(c=>c.bound.status==='unknown'),b=buildComposedReliefEnvelope(packet()).querySegment(c);
  assert.equal(b.status,'unknown');assert.equal(b.field,undefined);assert.equal(b.empty,undefined);assert.equal(b.miss,undefined);
});
