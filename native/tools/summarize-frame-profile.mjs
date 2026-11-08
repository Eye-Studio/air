import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const fields={CPU:['prepare','character','acquire','encode','submit','present'],
  GPU:['trace','direct','glass','specular','glossy','indirect','atmosphere','character','output','post','ui']};
const median=values=>{const a=values.toSorted((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;};

/** Aggregate already-reported window medians, never pretend they are raw frames. */
export function summarizeFrameProfiles(text){
  if(typeof text!=='string')throw TypeError('Profile log text required');
  const groups=new Map();
  for(const line of text.split(/\r?\n/)){
    if(!/frame-profile (?:CPU|GPU) /.test(line))continue;
    const match=/frame-profile (CPU|GPU) (.+) n=(\d+) [^\r\n]*median-ms=(\[[^\r\n]*\])\s*$/.exec(line);
    if(!match)throw Error('Malformed frame profile record');
    const [,kind,label,n,encoded]=match,count=Number(n),values=JSON.parse(encoded);
    if(!Number.isSafeInteger(count)||count<1||!Array.isArray(values)||values.length!==fields[kind].length
      ||!values.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0))throw Error('Invalid profile sample/window');
    const key=JSON.stringify([kind,label]);
    if(!groups.has(key))groups.set(key,{kind,label,windows:[],framesRepresented:0});
    const group=groups.get(key);group.windows.push(values);group.framesRepresented+=count;
    if(!Number.isSafeInteger(group.framesRepresented))throw Error('Profile frame count overflow');
  }
  if(!groups.size)throw Error('No CPU/GPU frame profile windows');
  return {scope:'Aggregates of reported window medians, not raw frame percentiles, total frame time or FPS.',
    groups:[...groups.values()].map(g=>({kind:g.kind,label:g.label,windowCount:g.windows.length,framesRepresented:g.framesRepresented,
      fields:Object.fromEntries(fields[g.kind].map((field,i)=>{const values=g.windows.map(row=>row[i]);
        return [field,{medianOfWindowMediansMs:median(values),minWindowMedianMs:values.reduce((a,b)=>Math.min(a,b)),maxWindowMedianMs:values.reduce((a,b)=>Math.max(a,b))}];}))}))};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [path,...extra]=process.argv.slice(2);if(!path||extra.length)throw Error('Expected PROFILE_LOG');
  process.stdout.write(JSON.stringify(summarizeFrameProfiles(readFileSync(path,'utf8')),null,2)+'\n');
}
