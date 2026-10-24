import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const manifest=JSON.parse(readFileSync(new URL('../docs/water-leaf-source-closure-2026-10-24.json',import.meta.url),'utf8'));
const tests=manifest.filter(path=>path.startsWith('tests/')&&path.endsWith('.test.mjs'));
if(!tests.length||tests.some(path=>!/^tests\/[a-z0-9-]+\.test\.mjs$/.test(path)))throw Error('Invalid or empty water component test manifest');
const result=spawnSync(process.execPath,['--test','--test-concurrency=1',...tests],{cwd:root,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
