// OFF pure legacy-query transform. No RHI scheduling or default registration.
import {batchDirectLocalEmitters} from './direct-local-emitter-batch.mjs';

function once(source,before,after){
  if(!before||source.split(before).length!==2)throw Error('Direct phase fusion source boundary drift');
  return source.replace(before,after);
}
function functions(source,range){
  const result=new Map();
  for(const m of source.matchAll(/\bfn\s+(\w+)\s*\(/g)){
    if(result.has(m[1]))throw Error('Duplicate phase helper');
    const r=range(source,m[1]);
    if(source.slice(r.start,r.end)!==r.text)throw Error('Phase helper range drift');
    result.set(m[1],r.text);
  }
  return result;
}

export function fuseDirectShadowQueryPhases(graph,{functionRange,selectStageModuleSource}={}){
  if(typeof functionRange!=='function'||typeof selectStageModuleSource!=='function')
    throw TypeError('Canonical function range and module selector required');
  if(graph?.manifest?.shadowPhaseFusion)throw Error('Direct phase fusion requires an unfused graph');
  // Pinned LEGACY admission only. Do not consume expanded batch source/schedule.
  batchDirectLocalEmitters(graph,{functionRange,selectStageModuleSource:()=>''});
  const body=graph.files['direct-shadow-body.wgsl'],character=graph.files['direct-shadow-character.wgsl'];
  const bodyFns=functions(body,functionRange),charFns=functions(character,functionRange);
  // Selection preserves all globals. Require identical non-function declarations
  // (including compute attributes) before borrowing the character-only helpers.
  const globals=(source,fns)=>{
    for(const text of fns.values())source=once(source,text,'');
    return source.replace(/\s/g,'');
  };
  if(globals(body,bodyFns)!==globals(character,charFns))throw Error('Direct phase global declaration drift');
  const bodyMain=bodyFns.get('directMain'),charMain=charFns.get('directMain');
  const bodyGuard='  if (sample.state != 2u) { return; }';
  const charGuard='  if (sample.state != 3u) { return; }';
  const end='  directStageRecords[recordIndex].samples[lane].state = state;\n}';
  const prefix=bodyMain.slice(0,bodyMain.indexOf(bodyGuard));
  if(prefix!==charMain.slice(0,charMain.indexOf(charGuard)))throw Error('Direct phase sample guard drift');
  const work=(main,guard)=>once(once(main,prefix+guard+'\n',''),end,'')
    .replace('  var state =','  state =');
  const bodyWork=work(bodyMain,bodyGuard),charWork=work(charMain,charGuard);
  const main=prefix+`  var state = sample.state;
  if (state != 2u && state != 3u) { return; }
  for (var phase = 0u; phase < 3u; phase++) {
    if (phase != 1u && state == 2u) {
${bodyWork}    } else if (phase == 1u && state == 3u) {
${charWork}    }
  }
  directStageRecords[recordIndex].samples[lane].state = state;
}`;
  let merged=once(body,bodyMain,main);
  for(const [name,text] of charFns){
    if(name==='directMain')continue;
    if(bodyFns.has(name)){
      if(bodyFns.get(name)!==text)throw Error('Direct phase shared helper drift: '+name);
    }else merged+='\n'+text;
  }
  const files={};
  for(const [file,source] of Object.entries(graph.files)){
    if(file==='direct-shadow-body.wgsl')files['direct-shadow-query.wgsl']=selectStageModuleSource(merged,'directMain');
    else if(file!=='direct-shadow-character.wgsl')files[file]=source;
  }
  const stageCatalog=[];
  for(const stage of graph.manifest.stageCatalog){
    if(stage.id==='directShadowBody')stageCatalog.push({...stage,id:'directShadowQuery',file:'direct-shadow-query.wgsl'});
    else if(stage.id!=='directShadowCharacter')stageCatalog.push({...stage});
  }
  const E=graph.manifest.shadowQueries.emitters;
  const executionStageIds=['directPrepare',...Array.from({length:E},()=>
    ['directShadowPrepare','directShadowQuery','directShadowReduce']).flat(),
  'directLighting','directSolarVisibility','directSolarLighting','directCompose'];
  return {...graph,files,manifest:{...structuredClone(graph.manifest),stageCatalog,executionStageIds,
    stages:Object.keys(files),stageOrder:executionStageIds.map(id=>id.slice(6).replace(/^./,c=>c.toLowerCase())),
    shadowPhaseFusion:{version:1,phases:3,ordered:true},
    execution:'Per tile: prepare; per emitter producer -> ordered body/character/body per-lane query -> reduce; unchanged local/solar/compose.',
  }};
}
