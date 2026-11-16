import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {verifyPrimarySkyViewMatchedEvidence as verify} from './helpers/primary-sky-view-matched-evidence.mjs';
test('matched v3 RHI sky matrix preserves18images and recomputes warm cost gates',async()=>{
  verify(await readFile(new URL('../docs/evidence/primary-sky-view-matched-rhi-20261116.zip',import.meta.url)),{
    sha256:'dcc2773530d3981f0720e6216150de87866ef63a817dcbdf88767adce5e76e9d',
    root:'primary-sky-view-matched-rhi-20261116/',version:3});
});
