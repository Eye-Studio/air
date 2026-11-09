import assert from 'node:assert/strict';

export function makeIndirectHitCases(frame,surface) {
  const sunAt=elevation=>{
    const f=frame.slice(), e=elevation*Math.PI/180;
    f.set(surface.up.map((v,i)=>v*Math.sin(e)+surface.north[i]*Math.cos(e)),40);
    return f;
  };
  const off=sunAt(15);off[43]=0;
  const dry=sunAt(15);dry[46]=0;
  const noGI=frame.slice();noGI[63]=0;
  return [
    {mode:'active',frame:frame.slice()},
    ...[15,45,75].map(e=>({mode:'lit-'+e,frame:sunAt(e),litRequired:true})),
    {mode:'sun-off',frame:off},
    {mode:'atmosphere-off',frame:dry,litRequired:true},
    {mode:'missing-hit-root',frame:sunAt(15),omit:'hitRoot',litRequired:true},
    {mode:'missing-sun-root',frame:sunAt(15),omit:'sunRoot'},
    {mode:'no-gi',frame:noGI}
  ];
}

function storedHit(lane,tag,allowInactive) {
  for(const key of ['origin','direction','hitNormalT','hitColorEmission','radiance']) {
    assert.equal(lane[key].length,4,key);assert.ok(lane[key].every(Number.isFinite),key);
  }
  assert.equal(lane.meta.length,4);
  assert.ok(lane.meta.every(x=>Number.isInteger(x)&&x>=0&&x<=0xffffffff));
  assert.equal(lane.meta[3],0);
  if(lane.meta.every(x=>x===0)){assert.ok(allowInactive,'Active-case lane disappeared');return false;}
  assert.equal(lane.meta[0],tag);
  const [needs,completed]=lane.meta.slice(1,3);
  if(needs===1 && completed===0) {
    assert.ok([...lane.hitNormalT,...lane.hitColorEmission].every(x=>x===0));return false;
  }
  assert.ok((needs===2 && completed===0)||(needs===0 && completed===1),'Unexpected lane state');
  assert.ok(lane.hitNormalT[3]>=0 && lane.hitColorEmission[3]>=0 && lane.hitColorEmission[3]<=.001);
  assert.ok(Math.abs(lane.hitNormalT.slice(0,3).reduce((s,v)=>s+v*v,0)-1)<=.0001,'Stored hit normal required');
  assert.ok(Math.abs(lane.direction.slice(0,3).reduce((s,v)=>s+v*v,0)-1)<=.0001,'Unit ray required');
  return true;
}

export function packIndirectHitInputs(lanes,tag=1,{allowInactive=false}={}) {
  assert.equal(lanes.length,4);assert.ok(Number.isInteger(tag)&&tag>0&&tag<=0xffffffff);
  const bytes=new ArrayBuffer(4*80), f=new Float32Array(bytes), u=new Uint32Array(bytes);
  for(const [i,lane] of lanes.entries()) {
    const valid=storedHit(lane,tag,allowInactive);
    if(!valid)continue;
    const values=[...lane.origin,...lane.direction,...lane.hitNormalT,...lane.hitColorEmission];
    assert.equal(values.length,16);assert.ok(values.every(Number.isFinite));
    f.set(values,i*20);u.set([tag,1,0,0],i*20+16);
  }
  return new Uint8Array(bytes);
}

export function compareIndirectHitReference(lanes,reference,frame,{omittedHit=false,allowInactive=false}={}) {
  assert.equal(reference.length,16);const records=[];
  for(const [i,lane] of lanes.entries()) {
    const expected=reference.slice(i*4,i*4+4),valid=storedHit(lane,1,allowInactive);
    if(!valid){assert.ok(expected.every(Number.isNaN));continue;}
    assert.ok(expected.every(Number.isFinite));assert.equal(expected[3],1);
    const sunDiff=Math.max(0,lane.hitNormalT.slice(0,3).reduce((a,v,j)=>a+v*frame[40+j],0));
    const lit=frame[44]>.5 && frame[43]>.001 && sunDiff>.0001;
    if(omittedHit && lit) {
      assert.deepEqual(lane.meta.slice(1,3),[2,0]);
    } else {
      assert.deepEqual(lane.meta.slice(1,3),[0,1]);
      assert.ok(lane.radiance.every(Number.isFinite));
      for(let c=0;c<3;c++)assert.ok(Math.abs(lane.radiance[c]-expected[c])<=1e-6+Math.abs(expected[c])*1e-5,
        `Hit ${i} channel ${c}: ${lane.radiance[c]} != canonical ${expected[c]}`);
      assert.equal(lane.radiance[3],1);
    }
    records.push({lane:i,sunDiff,lit,energy:expected.slice(0,3).reduce((a,v)=>a+Math.abs(v),0),
      reference:expected,actual:lane.radiance,pending:omittedHit&&lit});
  }
  return records;
}

export function summarizeIndirectHitQualification(results) {
  const modes=['active','lit-15','lit-45','lit-75','sun-off','atmosphere-off','missing-hit-root','missing-sun-root','no-gi'];
  assert.equal(results.length,modes.length);assert.equal(new Set(results.map(r=>r.mode)).size,modes.length);
  assert.ok(results.every(r=>modes.includes(r.mode)));
  for(const r of results) {
    if(r.mode!=='no-gi')assert.ok(r.comparison.length>0,'Nonempty actual hit coverage required');
    assert.equal(r.output.length,4);
    if(!r.mode.startsWith('missing-')){assert.ok(r.output.every(Number.isFinite));assert.equal(r.output[3],7.25);}
  }
  const lookup=mode=>{const r=results.find(x=>x.mode===mode);assert.ok(r,mode);return r;};
  for(const elevation of [15,45,75]) {
    const r=lookup('lit-'+elevation);
    assert.ok(r.comparison.some(h=>h.lit),'Real secondary hit must reach the lit gate');
  }
  assert.ok(results.filter(r=>r.mode.startsWith('lit-')).some(r=>r.comparison.some(h=>h.lit&&h.energy>1e-5)),
    'All-black lit reference cannot qualify sunlight transport');
  const missing=lookup('missing-hit-root');
  assert.ok(missing.comparison.some(h=>h.pending&&h.energy>1e-5));
  assert.deepEqual(missing.output,['NaN','NaN','NaN','NaN']);
  assert.deepEqual(lookup('missing-sun-root').output,['NaN','NaN','NaN','NaN']);
  assert.deepEqual(lookup('no-gi').output,[.5,.5,.5,7.25]);
  assert.ok(lookup('sun-off').comparison.every(h=>h.energy===0));
  assert.ok(lookup('atmosphere-off').comparison.some(h=>h.lit&&h.energy>1e-5));
  return {passed:true,scope:'Controlled real secondary-hit canonical radiance equivalence and required-root rejection. Not sky/full-frame numeric, image, scene admission, startup or FPS acceptance.'};
}

export function compareIndirectComposedReference(record,hitReference,skyReference) {
  const {pixel,lanes,mode}=record;assert.equal(lanes.length,4);
  assert.equal(pixel.staged.length,4);assert.equal(pixel.diffuse.length,4);
  assert.equal(hitReference.length,16);assert.equal(skyReference.length,16);
  assert.ok([...pixel.staged,...pixel.diffuse].every(Number.isFinite));
  const expected=pixel.staged.slice();
  if(mode!=='no-gi')for(let c=0;c<3;c++) {
    let sum=0;
    for(let i=0;i<4;i++) {
      const source=lanes[i].meta[1]===1?skyReference:hitReference;
      assert.equal(source[i*4+3],1);assert.ok(Number.isFinite(source[i*4+c]));
      sum=Math.fround(sum+source[i*4+c]);
      assert.ok(Number.isFinite(sum),'Reference accumulation overflow');
    }
    expected[c]=Math.fround(expected[c]+Math.fround(Math.fround(pixel.diffuse[c]*sum)*.25));
    assert.ok(Number.isFinite(expected[c]),'Reference composition overflow');
  }
  if(mode.startsWith('missing-')) {
    assert.deepEqual(record.output,['NaN','NaN','NaN','NaN']);
    return {expected,omitted:true,maxError:null};
  }
  assert.ok(record.output.every(Number.isFinite));assert.equal(record.output[3],expected[3]);
  let maxError=0;
  for(let c=0;c<3;c++) {
    const error=Math.abs(record.output[c]-expected[c]);maxError=Math.max(maxError,error);
    // One rgba16float ULP plus a small allowance for the alternate phase factoring.
    const ulp=2**(Math.max(-14,Math.floor(Math.log2(Math.max(Math.abs(expected[c]),2**-14))))-10);
    assert.ok(Number.isFinite(error)&&Number.isFinite(ulp),'Finite error budget required');
    assert.ok(error<=ulp+1e-6,`Composed channel ${c}: ${record.output[c]} != reference ${expected[c]}`);
  }
  return {expected,omitted:false,maxError};
}
