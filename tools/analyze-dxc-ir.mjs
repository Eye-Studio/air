/** Structural IR counts only; not GPU instructions or compiler cost attribution. */
export function analyzeDxcIr(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>16*1024*1024)throw Error('Bounded IR required');
  const lines=text.replaceAll('\r\n','\n').split('\n'),functions=[];
  let active=null;
  for(const line of lines){
    if(line.startsWith('define ')){
      if(active)throw Error('Nested IR definition');
      const match=line.match(/^define[^@]*@("[^"]+"|[^\s(]+)\(/);
      if(!match||!line.endsWith('{'))throw Error('Unsupported IR definition');
      active={name:match[1],lines:0,calls:0};
    }else if(active&&line==='}'){
      functions.push(active);active=null;
    }else if(active){
      if(line.trim()&&!line.trimStart().startsWith(';'))active.lines++;
      if(/\bcall\b/.test(line))active.calls++;
    }
  }
  if(active||!functions.length)throw Error('Incomplete IR functions');
  return {functionCount:functions.length,functions:functions.sort((a,b)=>b.lines-a.lines),
    limitation:'IR text structural counts, not runtime instructions or source-cost proof.'};
}
