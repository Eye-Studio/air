import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('../../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
const marker='  function createCompilerAdmission(';
const start=source.indexOf(marker),end=source.indexOf('  async function createWebGPUProRenderPipelines',start);
assert.ok(start>=0&&end>start);assert.equal(start,source.lastIndexOf(marker));
const context={};vm.runInNewContext(source.slice(start,end)+'\nthis.create=createCompilerAdmission;',context);
export const createCompilerAdmission=context.create;
