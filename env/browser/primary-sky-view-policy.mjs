/** Explicit local QA only; never change the authored scene to admit the route. */
export function primarySkyViewRequested({hostname,search,world,water,clouds}){
  const p=new URLSearchParams(search);
  return ['localhost','127.0.0.1','[::1]'].includes(hostname)
    &&world===true&&water===false&&clouds===false
    &&p.getAll('framePerf').length===1&&p.get('framePerf')==='1'
    &&p.getAll('primarySkyViewState').length===1&&p.get('primarySkyViewState')==='1'
    &&p.get('cooperativeAtmosphere')!=='1'&&p.get('proPrimarySkyMiss')!=='0';
}
