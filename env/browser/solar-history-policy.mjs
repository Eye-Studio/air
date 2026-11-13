/** Local explicit trial only; no public/default scene activation. */
export function shouldRequestSolarHistory({hostname,search,rocketMission,water,orbital,transmission}) {
  const p=new URLSearchParams(search);
  return ['localhost','127.0.0.1','[::1]'].includes(hostname)
    &&p.getAll('solarHistory').length===1&&p.get('solarHistory')==='1'
    &&p.getAll('framePerf').length===1&&p.get('framePerf')==='1'
    &&rocketMission===true&&water===false&&orbital===false&&transmission===false;
}
