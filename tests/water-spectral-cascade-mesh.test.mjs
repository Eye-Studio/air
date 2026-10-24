import test from 'node:test';
import assert from 'node:assert/strict';
import {createSpectralCascadeMesh} from '../engine/water/spectral-cascade-mesh.mjs';
import {createHash} from 'node:crypto';

test('spatial ordering preserves exact original vertices and every oriented face',()=>{
  const mesh=createSpectralCascadeMesh(),faces=[];
  for(let i=0;i<mesh.indices.length;i+=3)faces.push(Array.from(mesh.indices.subarray(i,i+3)).join(','));
  faces.sort();
  const hash=data=>createHash('sha256').update(data).digest('hex');
  assert.equal(hash(new Uint8Array(mesh.positions.buffer)),'0001d25ea00edab624dcec4dd2e79552fe9f9bf524481ad332d82afc534cb8f6');
  assert.equal(hash(faces.join(';')),'2c3ecd24ddb2b817b22a6dde53b129414a480e7e2d5383e80e064f3947dc16c9');
  assert.deepEqual(mesh.ranges.map(r=>[r.firstIndex,r.indexCount]),[[0,390528],[390528,384384],[774912,92160]]);
});

test('interior fine-grid leaf clusters are compact instead of row strips',()=>{
  const mesh=createSpectralCascadeMesh(),p=mesh.positions;
  // Skip the stitched perimeter: each interior Morton block has 32 faces.
  let checked=0,compact=0;
  for(let at=0;at<mesh.ranges[0].indexCount;at+=96){
    let xmin=Infinity,xmax=-Infinity,zmin=Infinity,zmax=-Infinity;
    for(let i=at;i<Math.min(at+96,mesh.ranges[0].indexCount);i++){
      const id=mesh.indices[i];xmin=Math.min(xmin,p[id*2]);xmax=Math.max(xmax,p[id*2]);
      zmin=Math.min(zmin,p[id*2+1]);zmax=Math.max(zmax,p[id*2+1]);
    }
    if(xmin<=-7.5||xmax>=7.5||zmin<=-7.5||zmax>=7.5)continue;
    // Stitch omissions shift leaf alignment, so a leaf can straddle blocks.
    if(Math.max(xmax-xmin,zmax-zmin)<=.5)compact++;checked++;
  }
  assert.ok(checked>3000);
  assert.ok(compact/checked>.9,`${compact}/${checked} compact leaves`);
});

test('nested mesh is one manifold surface, not overlapping stacked square grids',()=>{
  const mesh=createSpectralCascadeMesh(),p=mesh.positions,edges=new Map();let area=0;
  assert.equal(mesh.ranges.length,3);assert.equal(mesh.indices.length%3,0);
  assert.ok(mesh.vertexCount<150000);assert.ok(mesh.indices.length/3<300000);
  for(let i=0;i<mesh.indices.length;i+=3){
    const ids=Array.from(mesh.indices.subarray(i,i+3));assert.equal(new Set(ids).size,3);
    const [a,b,c]=ids.map(id=>{assert.ok(id<mesh.vertexCount);return [p[id*2],p[id*2+1]];});
    const signed=(b[1]-a[1])*(c[0]-a[0])-(b[0]-a[0])*(c[1]-a[1]);
    assert.ok(signed>0);area+=signed/2;
    for(let j=0;j<3;j++){
      const a=ids[j],b=ids[(j+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;
      const old=edges.get(key)??{count:0,direction:0,a,b};old.count++;old.direction+=a<b?1:-1;edges.set(key,old);
    }
  }
  assert.equal(area,512**2);
  let boundary=0;
  for(const e of edges.values()){
    assert.ok(e.count===1||e.count===2,`nonmanifold ${e.count}`);
    if(e.count===2){assert.equal(e.direction,0);continue;}
    const ax=p[e.a*2],az=p[e.a*2+1],bx=p[e.b*2],bz=p[e.b*2+1];
    assert.ok((ax===bx&&Math.abs(ax)===256)||(az===bz&&Math.abs(az)===256),'interior crack');boundary++;
  }
  assert.equal(boundary,512);
  assert.equal(mesh.vertexCount-edges.size+mesh.indices.length/3,1);
});

test('one vertex identity owns every shared seam coordinate and topology is reproducible',()=>{
  const a=createSpectralCascadeMesh(),seen=new Set();
  for(let i=0;i<a.positions.length;i+=2){
    const x=a.positions[i],z=a.positions[i+1],key=`${x},${z}`;
    assert.ok(!seen.has(key));seen.add(key);
    assert.equal(x*16,Math.round(x*16));assert.equal(z*16,Math.round(z*16));
    const r=Math.max(Math.abs(x),Math.abs(z));
    if(r===8){assert.equal(x*2,Math.round(x*2));assert.equal(z*2,Math.round(z*2));}
    if(r===64){assert.equal(x/4,Math.round(x/4));assert.equal(z/4,Math.round(z/4));}
  }
  const b=createSpectralCascadeMesh();assert.deepEqual(a.positions,b.positions);assert.deepEqual(a.indices,b.indices);
});
