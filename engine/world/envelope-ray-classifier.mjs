const freezeLeaf=(kind,t0,t1,bound,reason)=>Object.freeze({kind,t0,t1,
  ...(bound?{field:Object.freeze({min:bound.min,max:bound.max})}:{}),...(reason?{reason}:{})});

/** Bounded CPU interval classifier. A negative witness proves occupancy within
 * this operation model, NOT the first root. Clear requires full positive cover;
 * unsupported domains, contact, exhaustion and unsplittable time stay unknown.
 * This module has no renderer registration and makes no GPU/compiler guarantee.
 */
export function classifyEnvelopeRay({query,t0,t1,maxQueries=512,minSpan=.25,maxDepth=32,stopAtFirstUnresolved=false}={}){
  if(typeof query!=='function'||![t0,t1].every(Number.isFinite)||t0<0||t1<t0||t1>1e7
    ||!Number.isSafeInteger(maxQueries)||maxQueries<1||maxQueries>1e6
    ||!Number.isFinite(minSpan)||minSpan<=0||!Number.isInteger(maxDepth)||maxDepth<0||maxDepth>64
    ||typeof stopAtFirstUnresolved!=='boolean')
    throw RangeError('Envelope classifier requires finite supported range and bounded resource policy');
  const stack=[{t0,t1,depth:0}],leaves=[];let queries=0;
  function result(status,witness){
    leaves.sort((a,b)=>a.t0-b.t0||a.t1-b.t1);
    let domain=null;
    if(stopAtFirstUnresolved){
      let prefixEnd=t0,hasPrefix=false,firstUnresolved=null;
      for(const leaf of leaves){
        if(leaf.kind!=='clear'){firstUnresolved=leaf;break;}
        if(leaf.t0!==prefixEnd)break;
        prefixEnd=leaf.t1;hasPrefix=true;
      }
      domain={positivePrefix:hasPrefix?Object.freeze({t0,t1:prefixEnd}):null,firstUnresolved,
        coverageComplete:leaves[0]?.t0===t0&&leaves.at(-1)?.t1===t1
          &&leaves.every((leaf,i)=>i===0||leaves[i-1].t1===leaf.t0)};
    }
    return Object.freeze({status,t0,t1,queries,leaves:Object.freeze(leaves),
      ...domain,
      ...(witness?{witness}:{}),firstRootCertified:false,gpuCertified:false,
      scope:'Declared operation-model classification only; not GPU traversal or compiler certification'});
  }
  while(stack.length&&queries<maxQueries){
    const current=stack.pop(),{t0:a,t1:b,depth}=current,bound=query(a,b);queries++;
    if(!bound||!['bounded','unknown'].includes(bound.status))throw RangeError('Expected bounded or unknown query result');
    if(bound.status==='bounded'){
      const f=bound.field;
      if(!f||![f.min,f.max].every(Number.isFinite)||f.min>f.max)throw RangeError('Finite ordered field enclosure required');
      if(f.min>0){leaves.push(freezeLeaf('clear',a,b,f));continue;}
      if(f.max<0){
        const witness=freezeLeaf('blocked',a,b,f);leaves.push(witness);
        if(stopAtFirstUnresolved){
          for(const v of stack)leaves.push(freezeLeaf('unknown',v.t0,v.t1,null,'unvisited after negative witness'));
          stack.length=0;
        }
        return result('blocked',witness);
      }
    }
    const mid=a+(b-a)/2;
    if(b-a<=minSpan||depth>=maxDepth||!(mid>a&&mid<b)){
      leaves.push(freezeLeaf('unknown',a,b,bound.status==='bounded'?bound.field:null,
        bound.status==='unknown'?(bound.reason??'unsupported domain'):'zero/contact interval'));
      if(stopAtFirstUnresolved){
        for(const v of stack)leaves.push(freezeLeaf('unknown',v.t0,v.t1,null,'unvisited after first unresolved segment'));
        stack.length=0;
        return result('unknown');
      }
      continue;
    }
    stack.push({t0:mid,t1:b,depth:depth+1},{t0:a,t1:mid,depth:depth+1});
  }
  for(const v of stack)leaves.push(freezeLeaf('unknown',v.t0,v.t1,null,'query budget exhausted'));
  return result(leaves.some(v=>v.kind==='unknown')?'unknown':'clear');
}
