import test from 'node:test';
import assert from 'node:assert/strict';
import {createPointPolynomialFixture} from './helpers/point-polynomial-source.mjs';
import {preparePolynomialReliefSource} from '../engine/terrain/polynomial-relief-source.mjs';
import {prepareGeographicSectorHeightBounds} from '../engine/terrain/geographic-sector-height-bounds.mjs';
import {cubePoint} from '../engine/geometry/cube-sphere.mjs';

test('affine residual encloses canonical source across point/fade knots in an unwrapped date-line chart',()=>{
  const f=createPointPolynomialFixture({blendCells:2.5}),source=preparePolynomialReliefSource({snapshot:f.snapshot,generation:'affine'});
  for(const r of [{west:179.89,east:180.07,south:39.83,north:40.01},{west:179.94,east:180.01,south:39.89,north:39.96}]){
    const plane={height:15,latitude:r.north,longitude:r.west,slopeLatitude:1700,slopeLongitude:-2300};
    const bound=source.queryAffineResidual(r,plane);
    assert.equal(bound.generation,'affine');assert.equal(bound.gpuAdmitted,false);
    for(let y=0;y<=40;y++)for(let x=0;x<=40;x++){
      const lat=r.south+(r.north-r.south)*y/40,lon=r.west+(r.east-r.west)*x/40;
      const p=plane.height+plane.slopeLatitude*(lat-plane.latitude)+plane.slopeLongitude*(lon-plane.longitude);
      assert.ok(Math.abs(f.relief.sampleHeight(lat,lon)-p)<=bound.residualMeters);
    }
  }
  assert.throws(()=>source.queryAffineResidual({west:179.94,east:180.01,south:39.89,north:39.96},{}),/data/);
});

test('owned grid error bounds actual cube triangles, retaining old variation and opt-in identity',()=>{
  const f=createPointPolynomialFixture({blendCells:2.5});
  const old=prepareGeographicSectorHeightBounds({snapshot:f.snapshot,generation:'grid'});
  assert.equal(old.queryGridPositionError,undefined);
  const source=prepareGeographicSectorHeightBounds({snapshot:f.snapshot,generation:'grid',interpolationError:true});
  for(const level of [10,12,14,16])for(const side of [-1,0]){
    const n=2**level,cell={face:'nz',level,x:n/2+side,y:Math.floor((Math.tan(39.96*Math.PI/180)+1)*n/2)};
    const cells=4,bound=source.queryGridPositionError(cell,cells);
    assert.equal(bound.maximumVariation,old.queryGridVariation(cell,cells).maximumVariation);
    assert.ok(Number.isFinite(bound.maximumPositionError));assert.equal(bound.tightenedQuads,16);
    const at=(x,y)=>{
      const q=cubePoint(cell.face,2*(cell.x+x/cells)/n-1,2*(cell.y+y/cells)/n-1),length=Math.hypot(...q);
      const lat=Math.atan2(q[1],Math.hypot(q[0],q[2]))*180/Math.PI,lon=Math.atan2(q[0],q[2])*180/Math.PI;
      const r=f.snapshot.radius+f.relief.sampleHeight(lat,lon);return q.map(a=>a/length*r);
    };
    for(let y=0;y<cells;y++)for(let x=0;x<cells;x++)for(const tri of [
      [[x,y],[x+1,y],[x+1,y+1]],[[x,y],[x+1,y+1],[x,y+1]],
      [[x,y],[x+1,y],[x+.5,y+.5]],[[x+1,y],[x+1,y+.5],[x+.5,y+.5]],
    ]){
      const points=tri.map(([a,b])=>at(a,b));
      for(let i=0;i<=6;i++)for(let j=0;j<=6-i;j++){
        const w=[i/6,j/6,1-(i+j)/6];
        const exact=at(...[0,1].map(k=>tri.reduce((s,p,t)=>s+p[k]*w[t],0)));
        const packed=[0,1,2].map(k=>points.reduce((s,p,t)=>s+p[k]*w[t],0));
        assert.ok(Math.hypot(...exact.map((v,k)=>v-packed[k]))<=bound.maximumPositionError);
      }
    }
  }
});

test('unsupported polar chart keeps conservative variation rather than a partial positional bound',()=>{
  const f=createPointPolynomialFixture(),source=prepareGeographicSectorHeightBounds({snapshot:f.snapshot,generation:'pole',interpolationError:true});
  const cell={face:'py',level:2,x:1,y:1},bound=source.queryGridPositionError(cell,4);
  assert.equal(bound.maximumPositionError,null);assert.ok(bound.maximumVariation>=0);
});
