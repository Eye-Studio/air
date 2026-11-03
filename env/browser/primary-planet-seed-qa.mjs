/** Local same-pipeline A/B control. Does not compile, upload or replace a cover. */
export function attachPrimaryPlanetSeedQA({location,document,signal,rhi,onChange=()=>{},isBusy=()=>false}={}) {
  const params=new URLSearchParams(location?.search??'');
  const exact=(key)=>params.getAll(key).length===1&&params.get(key)==='1';
  if(!['localhost','127.0.0.1','[::1]'].includes(location?.hostname)
    ||!exact('planetPrimary')||!exact('primaryMeshControlQA')||!exact('framePerf')||params.has('qa'))return null;
  if(!signal||signal.aborted)return null;
  const panel=document.createElement('aside'),label=document.createElement('label');
  const input=document.createElement('input'),status=document.createElement('div');
  panel.id='primaryPlanetSeedQA';
  panel.style.cssText='position:fixed;top:230px;left:12px;z-index:9950;background:#142020ee;color:white;padding:8px;font:12px monospace';
  input.type='checkbox';input.checked=rhi.getPrimaryPlanetSeedStatus().enabled;
  const point=rhi.getPrimaryPlanetSeedStatus().mode==='point';
  label.append(input,point?'Primary point seed':'Primary mesh seed');panel.append(label,status);
  const refresh=()=>{status.textContent=input.checked?(point?'Seed enabled; requires qualified live source':'Seed enabled; requires admitted cover'):'Canonical primary query (seed disabled)';};
  let closed=false;
  const change=()=>{
    const previous=rhi.getPrimaryPlanetSeedStatus().enabled;
    try{if(isBusy())throw Error('GPU timing burst is running');rhi.setPrimaryPlanetSeedEnabled(input.checked);refresh();onChange();}
    catch(error){input.checked=rhi.getPrimaryPlanetSeedStatus()?.enabled??previous;status.textContent=String(error?.message??error);}
  };
  const dispose=()=>{if(closed)return;closed=true;input.removeEventListener('change',change);signal.removeEventListener('abort',dispose);panel.remove();};
  input.addEventListener('change',change);signal.addEventListener('abort',dispose,{once:true});
  refresh();document.body.append(panel);return Object.freeze({dispose});
}
