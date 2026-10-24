/** Extract one repository WGSL function, including single-line helpers. */
export function extractUniqueFunction(source,name){
  const matches=[...source.matchAll(new RegExp(`\\bfn ${name}\\(`, 'g'))];
  if(matches.length!==1)throw Error(`expected one authoritative ${name}`);
  const start=matches[0].index,brace=source.indexOf('{',start);
  if(brace<0)throw Error(`unterminated authoritative ${name}`);
  let depth=0,end=-1;
  for(let i=brace;i<source.length;i++){
    if(source[i]==='{')depth++;
    else if(source[i]==='}'&&--depth===0){end=i+1;break;}
  }
  if(end<0)throw Error(`unterminated authoritative ${name}`);
  const text=source.slice(start,end);
  if(/@group\b|@binding\b|var<storage|var<uniform/.test(text))throw Error(`${name} contains GPU declarations`);
  return text;
}

/** Retain the authoritative data layout rather than copying its fields. */
export function extractUniqueStruct(source,name){
  const matches=[...source.matchAll(new RegExp(`\\bstruct ${name}\\s*\\{`,'g'))];
  if(matches.length!==1)throw Error(`expected one authoritative ${name}`);
  const start=matches[0].index,end=source.indexOf('}',start);
  if(end<0)throw Error(`unterminated authoritative ${name}`);
  const text=source.slice(start,end+1);
  if(text.slice(text.indexOf('{')+1,-1).includes('{'))throw Error(`nested authoritative ${name}`);
  return text;
}
