/** Debug-origin instruction-text attribution, not GPU or compiler-time profiling. */
export function attributeDxcIr(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>32*1024*1024)throw Error('Bounded32MiB IR required');
  const metadata=new Map([...text.matchAll(/^!(\d+) = (.+)$/gm)].map(m=>[m[1],m[2]]));
  const scopeName=(id,seen=new Set())=>{
    if(seen.has(id))throw Error('Cyclic scope metadata');seen.add(id);
    const node=metadata.get(id);if(!node)throw Error('Missing scope metadata');
    if(node.includes('!DISubprogram(')){
      const name=node.match(/name: "([^"]+)"/);if(!name)throw Error('Missing subprogram name');return name[1];
    }
    const parent=node.match(/scope: !(\d+)/);if(!parent)throw Error('Unknown scope kind');
    return scopeName(parent[1],seen);
  };
  const start=text.indexOf('define void @dawn_entry_point() {');
  const end=text.indexOf('\n}',start);if(start<0||end<0)throw Error('Complete entry required');
  const counts=new Map();let instructions=0,unattributed=0;
  for(const raw of text.slice(start,end).split('\n').slice(1)){
    const line=raw.split(';',1)[0].trim();
    if(!line||line.endsWith(':'))continue;
    instructions++;
    const location=line.match(/!dbg !(\d+)/);
    if(!location){unattributed++;continue;}
    const node=metadata.get(location[1]);
    const scope=node?.match(/scope: !(\d+)/);if(!node?.includes('!DILocation(')||!scope)throw Error('Invalid debug location');
    const name=scopeName(scope[1]);counts.set(name,(counts.get(name)??0)+1);
  }
  return {instructions,unattributed,functions:[...counts].map(([name,lines])=>({name,lines})).sort((a,b)=>b.lines-a.lines),
    limitation:'Optimized instruction-text debug origin, not runtime frequency, GPU instructions or compiler cost per function.'};
}
