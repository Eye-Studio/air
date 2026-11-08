import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {summarizeFrameProfiles} from '../native/tools/summarize-frame-profile.mjs';
const root=new URL('../docs/evidence/native-release-profile-20261108/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
test('release and dev observations authenticate and summaries reproduce window-level statistics',()=>{
  const release=read('release-stderr.log');
  assert.equal(createHash('sha256').update(release).digest('hex'),'f2a977546391f8f74aaa33d30ec51503a058c1a7f6f8902c8bbecc26b7b26b13');
  assert.match(release.toString(),/Surface Bgra8Unorm 1280x800/);assert.match(release.toString(),/GPU backend: Vulkan/);
  assert.doesNotMatch(release.toString(),/ERROR|panicked at|Validation Error/);
  const dev=readFileSync(new URL('../docs/evidence/native-forest-window-20261108/after-window-stderr.log',import.meta.url));
  for(const [name,raw,count]of [['dev-summary.json',dev,35],['release-summary.json',release,53]]){
    const summary=JSON.parse(read(name));assert.deepEqual(summary,summarizeFrameProfiles(raw.toString()));
    const group=summary.groups.find(g=>g.kind==='CPU'&&g.label==='Лес с туманом 640x400 warming=false reflections=true solver=Ray revision=1');
    assert.equal(group.windowCount,count);assert.equal(group.framesRepresented,count*120);
    assert.match(summary.scope,/not raw frame percentiles/);
    assert.equal(summary.fps,undefined);assert.equal(summary.totalFrameMs,undefined);
  }
  const unmounted=read('unmounted-stderr.log');
  assert.equal(createHash('sha256').update(unmounted).digest('hex'),'0fc0676e55217d3064ea5559f8d6528ffef03520b3f69981b9ce9a97e5b7c4b9');
  assert.match(unmounted.toString(),/No packaged assets found beside/);
});
