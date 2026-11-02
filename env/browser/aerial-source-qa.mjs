export function attachAerialSourceQA({location,signal,rhi,onSelectionChange=()=>{},
  document:doc=document,crypto:crypt=globalThis.crypto}) {
  const params=new URLSearchParams(location.search);
  if(signal.aborted || params.get('framePerf')!=='1' || params.get('aerialSourceCompare')!=='1'
      || params.get('aerialSourceSpecialization')!=='1'
      || !['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return null;
  const panel=doc.createElement('fieldset');
  panel.id='aerialSourceQA';
  panel.style.cssText='position:fixed;right:12px;top:180px;z-index:51;width:min(420px,calc(100vw - 24px));box-sizing:border-box;max-height:340px;overflow:auto;background:#142020ee;color:#fff;font:12px monospace';
  const legend=doc.createElement('legend');legend.textContent='Aerial full/source comparison';
  const prepare=doc.createElement('button');prepare.textContent='Prepare both aerial sources';
  const label=doc.createElement('label'),toggle=doc.createElement('input');
  toggle.type='checkbox';toggle.disabled=true;label.append(toggle,'Specialized aerial source');
  const capture=doc.createElement('button');capture.textContent='Compare full/source HDR';capture.disabled=true;
  const omit=doc.createElement('button');omit.textContent='Omit source producer control';omit.disabled=true;
  const status=doc.createElement('pre');status.id='aerialSourceStatus';
  status.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';
  status.textContent='Unprepared; ordinary rendering unchanged';
  panel.append(legend,prepare,label,capture,omit,status);doc.body.append(panel);
  let closed=false,pending=false,identities=null;
  const show=value=>{if(!closed)status.textContent=typeof value==='string'?value:JSON.stringify(value,null,2);};
  const hash=async source=>Array.from(new Uint8Array(await crypt.subtle.digest('SHA-256',
    new TextEncoder().encode(source))),v=>v.toString(16).padStart(2,'0')).join('');
  const busy=value=>{pending=value;if(!closed){capture.disabled=value||!identities;
    omit.disabled=value||!identities;toggle.disabled=value||!identities;}};
  prepare.addEventListener('click',async()=>{
    if(closed||pending||identities)return;
    busy(true);prepare.disabled=true;show('Preparing actual full and admitted-source field pipelines');
    try{
      const sources=await rhi.prepareAerialSourceComparison();
      const result={};
      for(const name of ['reference','candidate']) {
        const source=sources[name];
        result[name]={capability:source.capability,producerSHA256:await hash(source.producer),
          resolveSHA256:await hash(source.resolve)};
      }
      if(closed)return;
      rhi.setAerialFieldSourceMode('full');rhi.setAerialFieldEnabled(true);
      identities=result;toggle.checked=false;onSelectionChange();
      show({state:'ready',selected:rhi.getAerialFieldStatus().sourceCapability,identities});
    }catch(error){show({state:'error',error:String(error)});if(!closed)prepare.disabled=false;}
    finally{busy(false);}
  },{signal});
  toggle.addEventListener('change',()=>{
    if(closed||pending||!identities)return;
    try{
      rhi.setAerialFieldSourceMode(toggle.checked?'specialized':'full');onSelectionChange();
      show({state:'selected',selected:rhi.getAerialFieldStatus().sourceCapability,identities});
    }catch(error){toggle.checked=!toggle.checked;show({state:'error',error:String(error)});}
  },{signal});
  const compare=async omitProducer=>{
    if(closed||pending||!identities)return;
    busy(true);show('Waiting for same-frame paired field HDR readback');
    try{
      const comparison=await rhi.requestAerialSourceComparison({omitProducer,
        expectedSource:identities.candidate.capability});
      show({state:'captured',omitProducer,identities,comparison});
    }catch(error){show({state:'error',error:String(error),omitProducer});}
    finally{busy(false);}
  };
  capture.addEventListener('click',()=>compare(false),{signal});
  omit.addEventListener('click',()=>compare(true),{signal});
  signal.addEventListener('abort',()=>{closed=true;panel.remove();},{once:true});
  return {panel};
}
