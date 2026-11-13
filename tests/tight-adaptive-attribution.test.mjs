import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {attributeTightAdaptive} from '../tools/tight-adaptive-attribution.mjs';
test('identical-ticket attribution rejects missing-affine hypothesis and retains parent looseness',async()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/tight-adaptive-attribution-20261114/cpu.zip',import.meta.url)));
 const result=await attributeTightAdaptive();assert.deepEqual(result,JSON.parse(Buffer.from(a['attribution.json'])));
 assert.equal(result.compared,8736);assert.equal(result.gpuAlreadyAffine,true);
 assert.equal(result.counts['straddling/positive'],3137);assert.equal(result.counts['unknown/positive'],273);
 assert.ok(result.widthRatios.parent.median>7&&result.widthRatios.altitude.median<1.02);
 const component=JSON.parse(Buffer.from(a['component-altitude.json'])).result;
 const affine=JSON.parse(Buffer.from(a['affine-altitude.json'])).result;
 assert.equal(component.wholeRays.sourceClear,0);assert.equal(affine.wholeRays.sourceClear,273);
});
test('exact hierarchy still leaves parent bounds substantially wider on its own matched tickets',async()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/exact-parent-attribution-20261114/cpu.zip',import.meta.url)));
 const result=await attributeTightAdaptive({exactParentRange:true});
 assert.deepEqual(result,JSON.parse(Buffer.from(a['result.json'])));
 assert.equal(result.compared,8736);assert.equal(result.exactParentRange,true);
 assert.equal(result.counts['straddling/positive'],2198);assert.equal(result.counts['unknown/positive'],273);
 assert.ok(result.widthRatios.parent.median>3&&result.widthRatios.altitude.median<1.02);
 await assert.rejects(()=>attributeTightAdaptive({exactParentRange:1}),TypeError);
});
