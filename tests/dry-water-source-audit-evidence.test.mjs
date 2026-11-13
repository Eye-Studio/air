import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createFrameUniformReadProjection} from '../engine/render/frame-uniform-read-projection.mjs';

test('source audit authenticates dry dependency removal without claiming GPU acceptance',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/dry-water-source-audit-20261113/source.zip',import.meta.url)));
  const json=name=>JSON.parse(Buffer.from(files[name])),report=json('report.json');
  assert.equal(report.defaultActivated,false);assert.equal(report.gpuExecuted,false);assert.equal(report.records.length,4);
  const scope=vm.createContext({window:{}});
  vm.runInContext(readFileSync('shaders/webgpu/wgsl-module-selector.js','utf8'),scope);
  for(const dry of [false,true]){
    const records=report.records.filter(r=>r.dryWaterSource===dry);
    const stages=records.map(record=>{
      const bytes=files[record.name],source=Buffer.from(bytes).toString();
      assert.equal(source.length,record.chars);assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256);
      assert.equal(source.includes('fn waterWaveSample('),!dry);
      return {source,roots:[record.id==='trace'?'traceMain':'atmosphereMain']};
    });
    const projection=createFrameUniformReadProjection(stages,scope.window.EngineWgslModuleSelector);
    assert.deepEqual({wordCount:projection.wordCount,words:projection.words},json((dry?'dry':'canonical')+'-projection.json'));
    assert.equal(projection.words.includes(3),!dry);assert.ok(projection.words.includes(107));
  }
  for(const path of ['engine/render/frame-uniform-read-projection.mjs','shaders/webgpu/ray-water.js','shaders/webgpu/ray-scene.js',
    'shaders/webgpu/ray-pass-manifest.js','tools/audit-dry-water-source.mjs'])
    assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
