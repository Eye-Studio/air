import {readFile,stat,writeFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
const names=['specularSolarLighting','shader.dxil','shader.asm','dxc-time-trace.json','stdout.log','stderr.log'];
export function summarizeDxcTrace(profile,trace,report,native){
  if(profile?.schema!==1||profile.kind!=='dxc-hlsl-time-profile'||profile.exitCode!==0
    ||!Number.isFinite(profile.wallMilliseconds)||profile.wallMilliseconds<0
    ||profile.sourceSha256!==native?.hlslSourceSha256||!isDeepStrictEqual(profile.nativeArguments,native.compilerArguments)
    ||!Array.isArray(profile.arguments)||!isDeepStrictEqual(profile.arguments.slice(0,profile.nativeArguments.length),profile.nativeArguments))throw Error('Source/argument-bound successful profile required');
  const tail=profile.arguments.slice(profile.nativeArguments.length),leaf=value=>typeof value==='string'?value.replace(/\\/g,'/').split('/').at(-1):null;
  if(tail.length!==6||tail[0]!=='-ftime-report'||typeof tail[1]!=='string'||!tail[1].startsWith('-ftime-trace=')
    ||leaf(tail[1].slice('-ftime-trace='.length))!=='dxc-time-trace.json'||tail[2]!=='-Fo'||leaf(tail[3])!=='shader.dxil'
    ||tail[4]!=='-Fc'||leaf(tail[5])!=='shader.asm')throw Error('Only diagnostic output/time flags may extend native arguments');
  const files=profile.files;
  if(!Array.isArray(files)||files.length!==names.length||!isDeepStrictEqual(files.map(f=>f.name).sort(),[...names].sort())
    ||files.some(f=>!Number.isSafeInteger(f.bytes)||f.bytes<0||f.bytes>64*1024*1024||!/^[0-9a-f]{64}$/.test(f.sha256??''))
    ||files.find(f=>f.name==='specularSolarLighting').sha256!==native.hlslSourceSha256)throw Error('Bounded complete profile file inventory required');
  if(!Array.isArray(trace?.traceEvents)||!trace.traceEvents.length||trace.traceEvents.length>100000||typeof report!=='string'||report.length>16*1024*1024)throw Error('Bounded trace/report required');
  const complete=trace.traceEvents.filter(event=>event.ph==='X');
  if(complete.some(event=>!Number.isFinite(event.ts)||event.ts<0||!Number.isFinite(event.dur)||event.dur<0||typeof event.name!=='string'))throw Error('Invalid complete trace event');
  const compile=complete.filter(event=>event.name==='Compile');
  if(compile.length!==1||compile[0].dur/1000>profile.wallMilliseconds+1)throw Error('One enclosed real Compile event required; Total rows are not equivalent');
  const rows=[];
  const pattern=/^;\s+(?:\d+(?:\.\d+)?\s+\(\s*\d+(?:\.\d+)?%\)\s+){3}(\d+(?:\.\d+)?)\s+\(\s*(\d+(?:\.\d+)?)%\)\s+(.+?)\s*$/;
  for(const line of report.split(/\r?\n/)){const match=line.match(pattern);if(match)rows.push({name:match[3],wallMilliseconds:Number(match[1])*1000,percentOfPassReport:Number(match[2])});}
  const totals=rows.filter(row=>row.name==='Total');
  if(totals.length!==1||totals[0].wallMilliseconds<=0||rows.length<2||rows.some(row=>!Number.isFinite(row.wallMilliseconds)||!Number.isFinite(row.percentOfPassReport)
    ||row.wallMilliseconds>totals[0].wallMilliseconds+0.1||row.percentOfPassReport<0||row.percentOfPassReport>100))throw Error('Complete compiler pass report required');
  const interesting=complete.filter(event=>['CGSCCPass-Function','RunFunctionPass','RunCallGraphSCCPass'].includes(event.name));
  return{scope:'Standalone Naga HLSL debug-policy compiler profile; nested trace events overlap and must not be summed; not Chrome/FPS/cold evidence',
    sourceSha256:native.hlslSourceSha256,nativeArguments:profile.nativeArguments,processWallMilliseconds:profile.wallMilliseconds,
    traceCompileMilliseconds:compile[0].dur/1000,passReportWallMilliseconds:totals[0].wallMilliseconds,
    topPassRows:rows.filter(row=>row.name!=='Total').sort((a,b)=>b.wallMilliseconds-a.wallMilliseconds).slice(0,10),
    topTraceEvents:interesting.sort((a,b)=>b.dur-a.dur).slice(0,12).map(event=>({name:event.name,detail:event.args?.detail??'',wallMilliseconds:event.dur/1000})),
    artifactBytes:Object.fromEntries(files.map(file=>[file.name,file.bytes])),note:'DXIL/disassembly sizes include debug information; not an instruction-count or driver occupancy estimate'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const[directory,nativePath,output]=process.argv.slice(2);if(!output||process.argv.length!==5)throw Error('Usage: summarize-dxc-time-trace.mjs PROFILE_DIRECTORY NATIVE_ANALYSIS NEW_OUTPUT');
  const profile=JSON.parse(await readFile(join(directory,'profile.json'),'utf8'));
  if(!Array.isArray(profile.files)||!isDeepStrictEqual(profile.files.map(f=>f.name).sort(),[...names].sort()))throw Error('Known local profile inventory required');
  for(const file of profile.files){const path=join(directory,file.name),info=await stat(path);if(!info.isFile()||info.size!==file.bytes||info.size>64*1024*1024)throw Error('Profile file extent changed');
    const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);if(hash.digest('hex')!==file.sha256)throw Error('Profile file hash changed');}
  const result=summarizeDxcTrace(profile,JSON.parse(await readFile(join(directory,'dxc-time-trace.json'),'utf8')),
    await readFile(join(directory,'stdout.log'),'utf8'),JSON.parse(await readFile(nativePath,'utf8')));
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({topPassRows:result.topPassRows.slice(0,3),artifactBytes:result.artifactBytes}));
}
