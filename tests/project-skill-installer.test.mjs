import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,copyFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {spawnSync} from 'node:child_process';
const available=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command','exit 0'],{windowsHide:true}).status===0;
test('installer copies references, scopes updates and preflights every file before copying',{skip:!available},()=>{
  const root=mkdtempSync(join(tmpdir(),'air-skill-install-'));
  try{
    const tools=join(root,'tools'),skills=join(root,'skills'),home=join(root,'installed');
    mkdirSync(tools);mkdirSync(skills);mkdirSync(home);
    const script=join(tools,'install-project-skills.ps1');
    copyFileSync(new URL('../tools/install-project-skills.ps1',import.meta.url),script);
    for(const name of ['air-one','air-two']){
      const source=join(skills,name);mkdirSync(join(source,'references'),{recursive:true});
      writeFileSync(join(source,'SKILL.md'),name);writeFileSync(join(source,'history.md'),'history');
      writeFileSync(join(source,'references','details.md'),'details');
    }
    const run=(...args)=>spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',script,'-SkillsHome',home,...args],
      {encoding:'utf8',windowsHide:true,timeout:30000});
    assert.equal(run('-Name','air-one').status,0);
    assert.equal(readFileSync(join(home,'air-one','history.md'),'utf8'),'history');
    assert.equal(readFileSync(join(home,'air-one','references','details.md'),'utf8'),'details');
    assert.equal(existsSync(join(home,'air-two')),false);
    writeFileSync(join(home,'air-one','references','details.md'),'local edit');
    writeFileSync(join(skills,'air-one','SKILL.md'),'new entry');
    assert.notEqual(run().status,0);
    assert.equal(readFileSync(join(home,'air-one','SKILL.md'),'utf8'),'air-one');
    assert.equal(existsSync(join(home,'air-two')),false);
    assert.equal(run('-Name','air-one','-Update').status,0);
    assert.equal(readFileSync(join(home,'air-one','SKILL.md'),'utf8'),'new entry');
    assert.equal(readFileSync(join(home,'air-one','references','details.md'),'utf8'),'details');
    assert.equal(run('-Name','air-one').status,0);
    assert.notEqual(run('-Name','air-unknown','-Update').status,0);
    assert.equal(existsSync(join(home,'air-two')),false);
    mkdirSync(join(home,'air-two'));
    mkdirSync(join(home,'air-two','history.md'));
    assert.notEqual(run('-Name','air-two','-Update').status,0);
    assert.equal(existsSync(join(home,'air-two','SKILL.md')),false);
  }finally{
    assert.equal(dirname(root),resolve(tmpdir()));
    assert.ok(basename(root).startsWith('air-skill-install-'));
    rmSync(root,{recursive:true,force:true});
  }
});
