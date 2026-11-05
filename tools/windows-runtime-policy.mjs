// Classification of import names is not proof that a clean OS supplies them.
const systemNames = new Set(['kernel32.dll','ntdll.dll','oleaut32.dll','bcryptprimitives.dll',
  'shlwapi.dll','user32.dll','shell32.dll','gdi32.dll','advapi32.dll','imm32.dll','opengl32.dll',
  'd3dcompiler_47.dll','ole32.dll','dwmapi.dll','uxtheme.dll','ucrtbase.dll']);

export function classifyWindowsImports(inspection) {
  if (inspection?.machine !== 'x64' || !Array.isArray(inspection.imports) || !Array.isArray(inspection.delayImports)
    || inspection.imports.length > 4096 || inspection.delayImports.length > 4096) throw Error('Bounded x64 import inspection required');
  const names = [...new Set([...inspection.imports,...inspection.delayImports].map(name=>{
    if(typeof name!=='string' || !/^[\x20-\x7e]{1,260}$/.test(name) || /[\\/:]/.test(name)) throw Error('Safe import basename required');
    return name.toLowerCase();
  }))].sort();
  const vcRuntimeNames=[],systemContractNames=[],unclassifiedNames=[];
  for(const name of names) {
    if(/^(?:msvcp|msvcr|vcruntime|concrt|vcomp)(?:\d+d?(?:_[a-z0-9]+)*|td)\.dll$/.test(name)) vcRuntimeNames.push(name);
    else if(systemNames.has(name) || /^(?:api|ext)-ms-win-[a-z0-9-]+\.dll$/.test(name)) systemContractNames.push(name);
    else unclassifiedNames.push(name);
  }
  return {machine:'x64',vcRuntimeNames,systemContractNames,unclassifiedNames,
    staticVcImportsAbsent:vcRuntimeNames.length===0,dynamicLoadsInspected:false,
    requiredSeparateChecks:['DXC dynamically loaded compiler pair','GPU driver and Vulkan/DX12 availability',
      'Clean-machine OS import availability'],publicationReady:false};
}
