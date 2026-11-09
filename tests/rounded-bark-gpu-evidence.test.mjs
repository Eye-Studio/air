import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const archive=readFileSync(new URL('../docs/evidence/rounded-bark-20261109/gpu.zip',import.meta.url));
assert.equal(archive.length,17918631);
assert.equal(hash(archive),'2d233530641bbc59f430e7e7ddc954f1a2604a2d21d837f94fdf883f71299676');
const files=unzipSync(archive),read=(mode,name)=>{
 const b=files[`rounded-bark-${mode}-20261109/${name}`];assert.ok(b,name);return Buffer.from(b.buffer,b.byteOffset,b.byteLength);
};
for(const mode of ['close','wide'])test(`rounded bark ${mode} actual GPU image and raw fog probes authenticate without FPS claims`,()=>{
 const report=JSON.parse(read(mode,'report.json')),fixture=JSON.parse(read(mode,'fixture.json'));
 for(const [name,pin] of Object.entries(report.pins)){const b=read(mode,name);assert.equal(b.length,pin.bytes,name);assert.equal(hash(b),pin.sha256,name);}
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesAfterDispose,0);
 assert.equal(report.qualityAccepted,false);assert.equal(report.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);
 assert.equal(fixture.vertices,88752);assert.equal(fixture.triangles,79632);assert.equal(fixture.mode,mode==='close'?'close-trunk':'wide');
 assert.equal(read(mode,'mesh-positions.bin').length,fixture.vertices*3*4);assert.equal(read(mode,'mesh-indices.bin').length,fixture.triangles*3*4);
 const atlas=PNG.sync.read(read(mode,'actual-atlas.bin'));assert.equal(atlas.width,1024);assert.equal(atlas.height,512);
 assert.deepEqual(atlas.data,read(mode,'palette-rgba8.bin'));assert.deepEqual(read(mode,'depth.bin'),read(mode,'after-depth.bin'));
 assert.deepEqual(read(mode,'material.bin'),read(mode,'after-material.bin'));
 for(const name of ['before-fog.png','after-fog.png']){const png=PNG.sync.read(read(mode,name));assert.equal(png.width,512);assert.equal(png.height,320);}
 const probes=JSON.parse(read(mode,'fog-probes.json'));assert.equal(probes.length,160);let maximum=0;
 for(const p of probes)for(let c=0;c<3;c++){const e=Math.abs(p.after[c]-p.expected[c]);assert.ok(e<=.00003+.002*Math.abs(p.expected[c]));maximum=Math.max(maximum,e);}
 assert.equal(maximum,report.maxFogError);assert.ok(report.treePixels>0&&report.groundPixels>0&&report.skyPixels>0);
});
