import assert from 'node:assert/strict';
/** Historical byte authentication only; not a requalification of old images. */
export function restoreCharacterEmissionFloorV0(source){
 const current='  let diffuse = albedo * (sunCol * 0.85 + skyAmb * 1.15);';
 const old='  let diffuse = albedo * (sunCol * 0.85 + skyAmb * 1.15) + albedo * 0.015;';
 if(source.includes(old)){assert.equal(source.split(old).length,2);assert.ok(!source.includes(current));return source;}
 assert.match(source,/fn characterRadiance\(/);assert.equal(source.split(current).length,2,'Unreviewed character source boundary');
 return source.replace(current,old);
}
