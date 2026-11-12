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
  assert.equal(r.fieldFront.bounded,275);assert.equal(r.fieldFront.unknown,0);
  assert.equal(r.fieldFront.negative,3);assert.equal(r.fieldFront.signCrossing,72);
  assert.equal(r.fieldFront.positive,200);
  assert.deepEqual(r.fieldFront.altitudeFallbacks,{});
  assert.ok(r.fieldFront.minMargin>0&&r.fieldFront.minMargin<=1);
  assert.deepEqual(r.pointReferenceFront,{bounded:275,unknown:0,positive:241,negative:15,signCrossing:19});
  assert.equal(r.refinement.domains,72);assert.equal(r.refinement.uniformSigned,0);
  assert.equal(r.refinement.unresolved,72);assert.equal(r.refinement.queries,1072);
  assert.equal(r.refinement.terminalSigned,3);assert.equal(r.refinement.terminalUnknown,569);
  const residual=r.refinement.firstTerminalUnknown;
  assert.ok(residual.parameterWidth<.02);assert.ok(residual.x.max-residual.x.min>.2);
  assert.equal(residual.cells,4);assert.ok(residual.midpoint.fieldSpeed.min<0&&residual.midpoint.fieldSpeed.max>0);
  const pure=r.pointRefinement;
  assert.equal(pure.domains,19);assert.equal(pure.queries,141);
  assert.equal(pure.diagnosticEvaluations,1);
  assert.equal(pure.terminalSigned,53);assert.equal(pure.terminalUnknown,27);
  assert.equal(pure.unresolved,19);assert.equal(pure.uniformSigned,0);
  assert.equal(pure.oppositeSignedWitnesses,12);
  assert.ok(pure.firstOppositeWitnesses[1].speed.min>0);
  assert.ok(pure.firstOppositeWitnesses[-1].speed.max<0);
  assert.equal(pure.firstOppositeInput.origin.length,3);
  assert.equal(pure.firstOppositeInput.direction.length,3);
  assert.ok(pure.firstOppositeInput.t0<=pure.firstOppositeWitnesses[1].t0);
  assert.ok(pure.firstOppositeInput.t1>=pure.firstOppositeWitnesses[-1].t1);
  const boundary=pure.firstTerminalUnknown;
  assert.equal(boundary.cells,2);
  assert.ok(boundary.x.min<143&&boundary.x.max>143);
  assert.ok(boundary.midpoint.fieldSpeed.max<0);
  const values=r.referenceValueFront;
  assert.equal(values.positive,273);assert.equal(values.negative,1);
  assert.equal(values.zeroIncluded,1);assert.equal(values.unknown,0);
  assert.equal(values.oppositeEndpoints,1);assert.equal(values.endpointQueries,2);
  assert.equal(values.firstBracket.input.name,'crossing-control');
  assert.ok(values.firstBracket.left.min>0&&values.firstBracket.right.max<0);
  assert.deepEqual(r.orderedReference,{clear:1,blocked:1,unknown:274,queries:17087,
    completePartitions:276,firstUnresolvedReasons:{'zero/contact interval':274,blocked:1}});
  const [x,y,z]=r.front.components.parent.firstDirectionBounds;
  assert.ok(x.min<0&&x.max>0);assert.ok(y.min>0&&z.min>0);
  assert.equal(r.sourceArchive,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.equal(r.rayArchive,'52255531bf70fb6dee4f29e82604639266e8c22e2512678ea35735f2615e4463');
});
