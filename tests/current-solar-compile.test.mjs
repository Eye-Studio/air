import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {parseCurrentSolarArgs} from '../tools/current-rhi-solar-compile.mjs';

test('compile-only owner requires two explicit absolute paths',()=>{
  const modulePath=resolve('module/index.js'),output=resolve('fresh');
  assert.deepEqual(parseCurrentSolarArgs([modulePath,output]),{modulePath,output});
  assert.deepEqual(parseCurrentSolarArgs([modulePath,output,'--vector-read']),{modulePath,output,vectorRead:true});
  for(const args of [[],[modulePath],['relative',output],[modulePath,'relative'],[modulePath,output,'--unsafe']]){
    assert.throws(()=>parseCurrentSolarArgs(args),/Absolute Dawn/);
  }
});
