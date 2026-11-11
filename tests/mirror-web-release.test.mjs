import test from 'node:test';
import assert from 'node:assert/strict';
import {mirrorWebRelease} from '../tools/mirror-web-release.mjs';
test('release mirror rejects inexact revisions and output traversal before network or file work',async()=>{
  for(const input of [{},{revision:'latest',evidenceDirectory:'docs/evidence/test'},
    {revision:'a'.repeat(40),evidenceDirectory:'../outside'},
    {revision:'a'.repeat(40),evidenceDirectory:'docs/evidence/x/../../else'},
    {revision:'A'.repeat(40),evidenceDirectory:'docs/evidence/test'},
    {revision:{toString:()=> 'a'.repeat(40)},evidenceDirectory:'docs/evidence/test'},
    {revision:'a'.repeat(40),evidenceDirectory:{toString:()=> 'docs/evidence/test'}}])await assert.rejects(mirrorWebRelease(input),/Exact revision/);
});
