// Candidate only: retain declarations and exact reachable function bodies.
export function splitPostTileStages(source, selector) {
  const entries=['tileMaxMain','tileNeighborMaxMain'];
  const modules=Object.fromEntries(entries.map(entry=>[entry,selector.selectStageModuleSource(source,entry)]));
  for(const entry of entries){
    const selected=modules[entry];
    if(selector.functionRange(selected,entry).text!==selector.functionRange(source,entry).text)
      throw Error('Post tile entry arithmetic changed');
    if(new RegExp(`\\bfn\\s+${entries.find(value=>value!==entry)}\\b`).test(selector.maskStageComments(selected)))
      throw Error('Post tile sibling retained');
  }
  return modules;
}
