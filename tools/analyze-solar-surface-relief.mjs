import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const [directory,output,family='surface',...extra]=process.argv.slice(2);
if(!directory||extra.length||!['surface','sky'].includes(family))throw Error('Expected fixture parent directory, optional output and surface/sky family');
const prefix=family==='sky'?'solar-sky-body':'solar-surface-relief';
const dirs=[`${prefix}-v1`,`${prefix}-parent-v1`,`${prefix}-composed-v1`];
const reports=[];
for(const dir of dirs){
 const root=join(resolve(directory),dir);
 const report=JSON.parse(await readFile(join(root,'report.json'),'utf8'));
 const receipt=JSON.parse(await readFile(join(root,'receipt.json'),'utf8'));
 if(reports.length&&(receipt.packetSHA256!==reports[0].receipt.packetSHA256||receipt.sourceRevision!==reports[0].receipt.sourceRevision))throw Error('Input provenance mismatch');
 if(report.status!=='PASS'||report.errors.length||report.words.length!==receipt.count*4
  ||report.completionRecords!==receipt.count)throw Error('Incomplete GPU result');
 const words=new Uint32Array(report.words),values=new Float32Array(words.buffer),queries=[];
 let skipped=0,hits=0,totalQueries=0,rootDifferences=0;
 for(let i=0;i<receipt.count;i++){
  const at=i*4;if(values[at+3]!==1234||![0,1].includes(values[at+2])||!Number.isFinite(values[at]))throw Error('Invalid result row');
  if(values[at+2]===0){skipped++;continue;}
  if(!Number.isInteger(values[at+1])||values[at+1]<0)throw Error('Invalid query count');
  queries.push(values[at+1]);totalQueries+=values[at+1];hits+=Number(values[at]>0);
  if(reports.length)rootDifferences+=Number(words[at]!==reports[0].words[at]);
 }
 queries.sort((a,b)=>a-b);
 reports.push({arm:dir,receipt,adapter:report.adapter,compileMillis:report.compileMillis,
  records:receipt.count,called:queries.length,skipped,hits,totalQueries,rootDifferences,
  medianQueries:queries[Math.floor(queries.length/2)],p95Queries:queries[Math.floor(queries.length*.95)],
  maxQueries:queries.at(-1),words});
}
const changed=reports.slice(1).some(r=>r.totalQueries!==reports[0].totalQueries);
const result={scope:`Authentic ${family} Solar global-root component only; instrumented counts, not GPU frame time or FPS`,
 arms:reports.map(({words,...report})=>({...report,queryReductionFraction:1-report.totalQueries/reports[0].totalQueries})),
 decision:changed?'Query-count reduction needs a matched uninstrumented timing gate; no full-frame acceptance.':'Both directional candidates preserve root bits and all query counts in this caller subset; no full-frame integration justified.'};
if(output)await writeFile(resolve(output),JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
