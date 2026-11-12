/** Exact ordered entry-body comparison modulo SSA names and debug locations. */
export function normalizeDxcEntryBody(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>32*1024*1024)throw Error('Bounded32MiB IR required');
  text=text.replaceAll('\r\n','\n');
  const definitions=[...text.matchAll(/^define /gm)];
  const header='define void @dawn_entry_point() {';
  if(definitions.length!==1||!text.slice(definitions[0].index).startsWith(header+'\n'))throw Error('One exact entry required');
  const start=definitions[0].index+header.length+1,end=text.indexOf('\n}',start);
  if(end<0)throw Error('Complete entry required');
  const types=new Set([...text.matchAll(/^(%(?:"[^"]+"|[-\w.$]+)) = type /gm)].map(m=>m[1]));
  const metadata=new Map();
  for(const m of text.matchAll(/^!(\d+) = (.+)$/gm)){
    if(metadata.has(m[1]))throw Error('Duplicate metadata id');
    metadata.set(m[1],m[2]);
  }
  const locals=new Map([['%0','%s0']]);
  const rename=token=>{
    if(types.has(token))return token;
    if(!locals.has(token))locals.set(token,'%s'+locals.size);
    return locals.get(token);
  };
  const output=[];
  for(let line of text.slice(start,end).split('\n')){
    const numeric=line.match(/^\s*; <label>:(\d+)/);
    const named=line.match(/^("[^"]+"|[-\w.$]+):/);
    if(numeric||named){output.push(rename('%'+(numeric?.[1]??named[1]))+':');continue;}
    line=line.split(';',1)[0].trim();
    if(!line)continue;
    line=line.replace(/, !dbg !\d+/g,'');
    line=line.replace(/!([\w.]+) !(\d+)/g,(_,kind,id)=>{
      if(kind!=='dx.precise')throw Error('Unsupported semantic metadata: '+kind);
      if(metadata.get(id)!=='!{i32 1}')throw Error('Unexpected precise metadata');
      return '!dx.precise !{i32 1}';
    });
    line=line.replace(/%(?:"[^"]+"|[-\w.$]+)/g,rename);
    output.push(line);
  }
  return output;
}

export function compareDxcEntryBodies(left,right){
  const a=normalizeDxcEntryBody(left),b=normalizeDxcEntryBody(right);
  const firstDifference=a.findIndex((line,i)=>line!==b[i]);
  return {identical:firstDifference<0&&a.length===b.length,leftLines:a.length,rightLines:b.length,
    firstDifference:firstDifference>=0?firstDifference:a.length===b.length?null:Math.min(a.length,b.length),
    scope:'Ordered entry body modulo local SSA/block names and debug locations; not full module/resources or GPU equivalence.'};
}
