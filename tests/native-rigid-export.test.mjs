import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
import {createRocketPlumeWGSL} from '../shaders/webgpu/rocket-plume.mjs';

test('native rigid export is byte-identical to actual browser Pro surface, not a fork',()=>{
  const dir=mkdtempSync(join(tmpdir(),'air-rigid-export-'));
  try {
    const result=spawnSync(process.execPath,['native/tools/assemble-shaders.mjs','--out-dir',dir],{encoding:'utf8',windowsHide:true,timeout:60000});
    assert.equal(result.status,0,result.stderr);
    assert.equal(readFileSync(join(dir,'rigid-pro.wgsl'),'utf8'),RIGID_PRO_SURFACE_WGSL);
    assert.equal(readFileSync(join(dir,'rocket-plume.wgsl'),'utf8'),createRocketPlumeWGSL({metricDepth:true,litSmoke:true}));
    const native=readFileSync(new URL('../native/src/gfx/rigid_pass.rs',import.meta.url),'utf8');
    assert.match(native,/include_str!\("\.\.\/\.\.\/shaders\/generated\/rigid-pro\.wgsl"\)/);
    assert.doesNotMatch(native,/fn\s+fsMain|fn\s+rigidSurfaceRadiance/);
  } finally {
    assert.match(relative(tmpdir(),dir),/^air-rigid-export-[^/\\]+$/);
    rmSync(dir,{recursive:true,force:true});
  }
});
