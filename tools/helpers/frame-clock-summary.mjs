const scope='Diagnostic host receipt-clock correlation only; not causality or performance acceptance';
const metrics=['graphicsMHz','memoryMHz','gpuUtilPercent','powerW'];
function csv(line){
  const fields=[];let value='',quoted=false,closed=false;
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(quoted){if(c==='"'){if(line[i+1]==='"'){value+='"';i++;}else{quoted=false;closed=true;}}else value+=c;}
    else if(c===','){fields.push(value.trim());value='';closed=false;}
    else if(c==='"'){if(value.trim()||closed)throw Error('Unexpected CSV quote');value='';quoted=true;}
    else{if(closed&&!/\s/.test(c))throw Error('Characters after CSV quote');value+=c;}
  }
  if(quoted)throw Error('Unclosed CSV quote');fields.push(value.trim());
  if(fields.length!==8)throw Error('Expected exactly eight CSV columns');return fields;
}
function unknown(value){return /^(?:N\/A|null|\[N\/A\]|unsupported|not supported|\[not supported\])$/i.test(value);}
function number(value,unit,max=Infinity){
  if(unknown(value))return null;
  const match=value.match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s*(MHz|%|W))?$/);
  if(!match||(match[2]!==undefined&&match[2]!==unit))throw Error('Invalid '+unit+' metric: '+value);
  const n=Number(match[1]);if(!Number.isFinite(n)||n<0||n>max)throw Error('Out-of-range '+unit+' metric');return n;
}
function stats(samples){
  return Object.fromEntries(metrics.map(key=>{
    const values=samples.map(s=>s[key]).filter(v=>v!==null);
    return [key,{samples:values.length,min:values.length?Math.min(...values):null,max:values.length?Math.max(...values):null}];
  }));
}

/** Pure bounded interpretation of captureObservedFrames output. Raw input stays caller-owned. */
export function summarizeFrameClockObservation(observation){
  const errors=[],samples=[],frames=[];
  const rawFrames=observation?.frames,clock=observation?.clockObservation;
  const result={diagnosticOnly:true,scope,errors,sampleCount:0,cohort:stats([]),frames,
    coverage:{frames:0,sampledFrames:0,unknownFrames:0},observer:clock?structuredClone(clock):null};
  if(!observation||!Array.isArray(rawFrames)||rawFrames.length>1024){errors.push('Invalid bounded frame list');return result;}
  let lastEnd=-Infinity,lastIndex=-1;
  for(const frame of rawFrames){
    if(!Number.isInteger(frame?.index)||frame.index<0||frame.index<=lastIndex
      ||!Number.isFinite(frame.hostStartMs)||!Number.isFinite(frame.hostEndMs)
      ||frame.hostStartMs<lastEnd||frame.hostEndMs<frame.hostStartMs){errors.push('Invalid monotonic frame intervals');return result;}
    lastIndex=frame.index;lastEnd=frame.hostEndMs;
  }
  const rows=clock?.rows??[];
  if(!Array.isArray(rows)||rows.length>4096){errors.push('Invalid bounded observer rows');return result;}
  let byteCount=0,lastHost=-Infinity;
  // Validate the entire raw collection before correlation; invalid ordering never
  // produces apparently trusted partial frame summaries.
  for(const [index,row]of rows.entries()){
    if(!Number.isFinite(row?.hostMs)||row.hostMs<lastHost||typeof row.line!=='string'){
      errors.push('Invalid monotonic observer row '+index);return result;
    }
    lastHost=row.hostMs;byteCount+=Buffer.byteLength(row.line,'utf8')+1;
    if(byteCount>65536){errors.push('Observer text exceeds 64KiB');return result;}
    try{
      if(/[\r\n]/.test(row.line))throw Error('Embedded newline');
      const [timestamp,indexText,name,pstate,g,m,u,p]=csv(row.line);
      if(!timestamp||!/^\d+$/.test(indexText)||!Number.isSafeInteger(Number(indexText))||!name
        ||(!/^P\d+$/.test(pstate)&&!unknown(pstate)))throw Error('Invalid timestamp/index/name/pstate');
      samples.push({hostMs:row.hostMs,timestamp,gpuIndex:Number(indexText),name,pstate:unknown(pstate)?null:pstate,
        graphicsMHz:number(g,'MHz'),memoryMHz:number(m,'MHz'),gpuUtilPercent:number(u,'%',100),powerW:number(p,'W')});
    }catch(error){errors.push('Row '+index+': '+error.message);}
  }
  if(new Set(samples.map(sample=>sample.gpuIndex)).size>1)errors.push('Multiple GPU indices are unsupported');
  if(errors.length)return result;
  const correlated=samples.filter(s=>rawFrames.some(f=>s.hostMs>=f.hostStartMs&&s.hostMs<=f.hostEndMs));
  result.sampleCount=samples.length;result.cohort={sampleCount:correlated.length,...stats(correlated)};
  for(const frame of rawFrames){
    const matching=samples.filter(s=>s.hostMs>=frame.hostStartMs&&s.hostMs<=frame.hostEndMs);
    frames.push({index:frame.index,sampleCount:matching.length,status:matching.length?'sampled':'unknown',
      ...stats(matching),gpuIndices:[...new Set(matching.map(s=>s.gpuIndex))],
      pstates:[...new Set(matching.map(s=>s.pstate).filter(v=>v!==null))]});
  }
  const sampledFrames=frames.filter(f=>f.sampleCount>0).length;
  result.coverage={frames:frames.length,sampledFrames,unknownFrames:frames.length-sampledFrames};
  return result;
}
