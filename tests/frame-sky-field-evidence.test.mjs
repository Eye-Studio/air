import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createOpticalEvidenceReader} from '../tools/helpers/optical-evidence-reader.mjs';
import {summarizeSkyFieldDomainErrors} from '../tools/helpers/sky-field-domain-fixture.mjs';
import {restoreDefaultFrameSkyInput} from './helpers/frame-sky-input-revision.mjs';

const base = new URL('../docs/evidence/frame-sky-field-20261109/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', base)));
const naga = JSON.parse(await readFile(new URL('naga.json', base)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const normalize = bytes => bytes.toString().replaceAll('\r\n','\n');
for (const entry of index.cases) {
  test('actual frame-sky GPU archive: '+entry.label, async () => {
    const reader = await createOpticalEvidenceReader(new URL(entry.label+'/', base));
    for (const name of Object.keys(reader.index.artifacts)) await reader.readArtifact(name);
    const raw = await reader.readArtifact('report.json'); assert.equal(sha(raw), entry.reportSha256);
    const report = JSON.parse(raw), fixture = JSON.parse(await reader.readArtifact('fixture.json'));
    assert.equal(report.executionPassed,true); assert.deepEqual(report.errors,[]);
    assert.equal(report.domainAccepted,entry.domainAccepted);
    assert.equal(fixture.origins.length,40);
    assert.equal(fixture.directions.length,256);
    for (const [name,pin] of Object.entries(report.pins)) {
      const bytes = await reader.readArtifact(name); assert.equal(bytes.length,pin.bytes); assert.equal(sha(bytes),pin.sha256);
    }
    const rgb = {exact:[], lookup:[]}, count = fixture.origins.length*fixture.directions.length;
    for(let i=0;i<fixture.descriptors.length;i++)for(const role of ['exact','lookup']) {
      const bytes = await reader.readArtifact(role+'-'+i+'.bin'); assert.equal(bytes.length,count*16);
      for(let j=0;j<count;j++) {
        assert.equal(bytes.readFloatLE(j*16+12),1);
        for(let c=0;c<3;c++)rgb[role].push(bytes.readFloatLE(j*16+c*4));
      }
    }
    const summary = summarizeSkyFieldDomainErrors(fixture,rgb.exact,rgb.lookup);
    assert.deepEqual(summary,report.summary);
    const mean = Math.max(...summary.results.flatMap(r=>[...r.unoccludedMean.relativeError,...r.visibilityWeightedMean.relativeError]));
    assert.equal(mean,report.maxMeanRelativeError);
    assert.equal(report.domainAccepted,mean<=0.01&&summary.maxComponentRelativeError<=0.05);
    assert.ok(report.changedComponents>100);
    assert.equal(report.beforeDispose.liveTickets,0);assert.equal(report.beforeDispose.allocations,3);
    assert.equal(report.afterDispose.resources,0);assert.equal(report.afterDispose.allocations,report.afterDispose.retirements);
    assert.ok(report.snapshots.every(s=>s.resources<=3&&s.liveTickets<=3&&!s.errors.length));
    assert.match(report.scope,/No scene graph\/native\/frontend\/FPS/);
    assert.equal(naga.gpuExecution,false);
    const modules=naga.modules.filter(module=>module.label===entry.label); assert.equal(modules.length,3);
    for(const module of modules) {
      const bytes=await reader.readArtifact(module.file);
      assert.equal(bytes.length,module.bytes);assert.equal(sha(bytes),module.sha256);assert.equal(module.passed,true);
    }
    if(entry.label==='phase-day'||entry.label==='phase-day-rotated') {
      assert.equal(fixture.queryCount,92160); assert.ok(mean<0.0016);
      assert.ok(summary.maxComponentRelativeError<0.013);
      for(const path of ['rhi/webgpu-frame-sky-field.mjs','tools/helpers/sky-field-domain-fixture.mjs','shaders/webgpu/phase-factored-sky-field.mjs']) {
        const saved = await reader.readArtifact('source-'+path.replaceAll('/','__'));
        const current=await readFile(new URL('../'+path,import.meta.url));
        // Historical owner source only: the strict optional packer extension
        // does not retroactively requalify these old GPU executions.
        assert.equal(normalize(saved),path==='rhi/webgpu-frame-sky-field.mjs'
          ? restoreDefaultFrameSkyInput(current) : normalize(current),path);
      }
    }
  });
}
