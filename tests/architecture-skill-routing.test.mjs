import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const path=resolve(root,'skills/air-render-architecture/SKILL.md');
const skill=readFileSync(path,'utf8');
test('architecture entrypoint is bounded and routes the existing arena to latest character result',()=>{
  assert.ok(skill.split('\n').length<=80);
  assert.match(skill,/external arena ALREADY exists/);
  assert.match(skill,/lab-character-specular-rhi-2026-11-11\.md/);
  assert.match(skill,/all8[\s\S]*median gates fail5%/);
  assert.match(skill,/RHI integration is[\s\S]*isolated/);
  for(const match of skill.matchAll(/`((?:\.\.\/|history\.md)[^`]+)`/g))
    assert.ok(existsSync(resolve(dirname(path),match[1])),match[1]);
});
test('history remains searchable but historical next-step report points to superseding evidence',()=>{
  const history=readFileSync(resolve(dirname(path),'history.md'),'utf8');
  assert.match(history,/Historical evidence only/);
  assert.match(history,/Latestreceiver-loopv3/);
  assert.ok(history.length>50000);
  const old=readFileSync(resolve(root,'docs/rocket-specular-shadow-batch-2026-11-11.md'),'utf8');
  assert.match(old.slice(0,650),/HAS BEEN[\s\S]*implemented/);
  assert.match(old.slice(0,650),/lab-character-specular-rhi-2026-11-11\.md/);
});
