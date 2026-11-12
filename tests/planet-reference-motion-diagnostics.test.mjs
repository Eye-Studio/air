import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnosePlanetReferenceMotion} from '../tools/planet-reference-motion-diagnostics.mjs';
test('retained front domains isolate parent angular admission as the remaining bottleneck',()=>{
  const r=diagnosePlanetReferenceMotion();
  assert.equal(r.rays,276);assert.equal(r.bounded,2);assert.equal(r.unknown,274);
  assert.equal(r.front.rays,275);assert.equal(r.front.bounded,2);assert.equal(r.front.unknown,273);
  for(const name of ['actor','camera','mask']){
    assert.equal(r.front.components[name].bounded,275);
    assert.equal(r.front.components[name].unknown,0);
  }
  assert.deepEqual(r.front.components.parent.reasons,
    {'Parent direction requires positive normal Z and fixed normal X/Y signs':273});
  assert.deepEqual(r.front.components.parent.failedAxes,{fixedX:273});
  assert.deepEqual(r.front.referenceParentCoordinates,{bounded:275,unknown:0});
  assert.equal(r.referenceFront.rays,275);assert.equal(r.referenceFront.bounded,275);
  assert.equal(r.referenceFront.unknown,0);
  for(const part of Object.values(r.referenceFront.components))assert.equal(part.bounded,275);
  assert.equal(r.fieldFront.bounded,273);assert.equal(r.fieldFront.unknown,2);
  assert.equal(r.fieldFront.negative,3);assert.equal(r.fieldFront.signCrossing,71);
  assert.equal(r.fieldFront.positive,199);
  assert.deepEqual(r.fieldFront.altitudeFallbacks,{'reference-sign-crossing':2});
  assert.ok(r.fieldFront.minMargin>0&&r.fieldFront.minMargin<=1);
  const [x,y,z]=r.front.components.parent.firstDirectionBounds;
  assert.ok(x.min<0&&x.max>0);assert.ok(y.min>0&&z.min>0);
  assert.equal(r.sourceArchive,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.equal(r.rayArchive,'52255531bf70fb6dee4f29e82604639266e8c22e2512678ea35735f2615e4463');
});
