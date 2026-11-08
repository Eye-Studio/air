/** Temporary scene defaults must not become global menu preferences. User
 * input is deliberately retained; programmatic assignment emits no input and
 * never writes persisted preferences. Owner restores once on scene closure. */
export function createSceneSettingOverrides(entries){
  if(!Array.isArray(entries)||!entries.length)throw TypeError('Scene setting entries required');
  const seen=new Set();
  const records=entries.map(({element,value})=>{
    if(!element||typeof element.addEventListener!=='function'||typeof element.removeEventListener!=='function'||seen.has(element))throw TypeError('Unique setting elements required');
    seen.add(element);
    const checkbox=element.type==='checkbox',property=checkbox?'checked':'value';
    if(checkbox?typeof value!=='boolean':typeof value!=='string')throw TypeError('Typed scene setting value required');
    if(element.tagName==='SELECT'&&![...element.options].some(o=>o.value===value))throw RangeError('Unknown scene setting option');
    return {element,property,original:element[property],value,dirty:false};
  });
  let restored=false;
  for(const record of records){
    record.onInput=()=>{record.dirty=true;};
    record.element.addEventListener('input',record.onInput);record.element.addEventListener('change',record.onInput);
    record.element[record.property]=record.value;
  }
  return {restore(){
    if(restored)return;restored=true;
    for(const record of records){
      record.element.removeEventListener('input',record.onInput);record.element.removeEventListener('change',record.onInput);
      if(!record.dirty)record.element[record.property]=record.original;
    }
  }};
}
