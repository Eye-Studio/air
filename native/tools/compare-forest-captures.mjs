import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const [beforePath,afterPath,...extra]=process.argv.slice(2);
if(!beforePath||!afterPath||extra.length)throw Error('Expected BEFORE_DIRECTORY AFTER_DIRECTORY');
function capture(directory){
  directory=resolve(directory);
  const bytes=readFileSync(join(directory,'report.json')),report=JSON.parse(bytes);
  if(report.execution_passed!==true||report.errors.length||report.width!==640||report.height!==400)
    throw Error('Successful 640x400 capture required');
  for(const[name,pin]of Object.entries(report.pins)){
    if(!/^[a-zA-Z0-9_.-]+$/.test(name)||name.startsWith('.'))throw Error('Unsafe artifact name');
    const raw=readFileSync(join(directory,name));
    if(raw.length!==pin.bytes||sha(raw)!==pin.sha256)throw Error('Invalid artifact '+name);
  }
  return {directory,report,sha256:sha(bytes)};
}
const before=capture(beforePath),after=capture(afterPath);
if(before.report.backend!==after.report.backend||before.report.profile!==after.report.profile
  ||JSON.stringify(before.report.overrides)!==JSON.stringify(after.report.overrides))throw Error('Different capture settings');
const names=Object.keys(before.report.pins).filter(name=>name.endsWith('.bin')&&!name.includes('timestamps')).sort();
if(names.length!==21)throw Error('Expected complete 21 geometry/radiance/frame artifacts');
const artifacts=names.map(name=>{
  const a=readFileSync(join(before.directory,name)),b=readFileSync(join(after.directory,name));
  if(!a.equals(b))throw Error('Changed native frame artifact: '+name);
  return {name,bytes:a.length,sha256:sha(a)};
});
process.stdout.write(JSON.stringify({beforeReportSha256:before.sha256,afterReportSha256:after.sha256,
  exact:true,artifacts,scope:'Exact binary replay identity, not a CPU speedup or application FPS measurement.'},null,2)+'\n');
