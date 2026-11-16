import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {verifyPrimarySkyViewMatchedEvidence as verify} from './helpers/primary-sky-view-matched-evidence.mjs';
test('actual v4 camera-resident RHI matrix preserves18images and all cost gates',async()=>{
  verify(await readFile(new URL('../docs/evidence/primary-sky-view-v4-matched-rhi-20261116.zip',import.meta.url)),{
    sha256:'056444c2689c53781749af38f3d10ecf3395ce0d741ad211d3ee085ea0a541dd',
    root:'primary-sky-view-v4-matched-rhi-20261116/',version:4});
});
