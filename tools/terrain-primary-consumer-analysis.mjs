import{createHash}from'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const half=word=>{const s=word&32768?-1:1,e=word>>>10&31,m=word&1023;return e===31?(m?NaN:s*Infinity):s*(e?(1+m/1024)*2**(e-15):m*2**-24);};
export function analyzeTerrainPrimaryConsumer(report,fixture,globalPacket){
  if(report?.pass!==true||report.inputSha256!==sha(JSON.stringify(fixture))||report.globalSha256!==sha(globalPacket)
      ||!Array.isArray(report.errors)||report.errors.length||report.admission?.accepted!==true
      ||JSON.stringify(report.cases?.map(v=>v.mode))!=='["ground","objects","disabled","empty","wrong-dimensions","earlier-global"]'
      ||fixture.queryInstrumentation!==true
      ||fixture.distanceAllowanceMeters!==1e-4||fixture.normalAllowance!==2e-4||fixture.colorAllowance!==.002)
    throw Error('Complete input-bound primary consumer report required');
  const cases=[];let failures=0;
  for(const run of report.cases){
    if(!Array.isArray(run.outputs)||run.outputs.length!==2)throw Error('Two primary output sets required');
    const data=run.outputs.map(banks=>{
      if(!Array.isArray(banks)||banks.length!==4)throw Error('All primary G-buffer banks required');
      return banks.map((bank,i)=>{
        const wide=i===0||i===3;
        if(!Array.isArray(bank.words)||bank.words.length!==fixture.width*fixture.height*(wide?4:2)
            ||!bank.words.every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff))throw Error('Complete primary words required');
        const words=Uint32Array.from(bank.words);if(sha(words)!==bank.sha256)throw Error('Primary word hash mismatch');
        return wide?new Float32Array(words.buffer):Float32Array.from(new Uint16Array(words.buffer),half);
      });
    });
    let hint;
    if(run.mode==='earlier-global'){
      if(!Array.isArray(run.hintWords)||run.hintWords.length!==fixture.width*fixture.height*4
          ||!run.hintWords.every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff))throw Error('Earlier-root hint words required');
      hint=new Float32Array(Uint32Array.from(run.hintWords).buffer);
    }
    const[a,b]=data;let mismatches=0,maxDistanceError=0,maxNormalError=0,maxColorError=0,objectPixels=0,bodyPixels=0,globalWinsPixels=0;
    for(let at=0;at<fixture.width*fixture.height*4;at+=4){
      const distance=Math.max(Math.abs(a[0][at+3]-b[0][at+3]),Math.abs(a[3][at+2]-b[3][at+2]));
      const normal=Math.hypot(...[0,1,2].map(k=>a[0][at+k]-b[0][at+k]));
      const color=Math.max(...[0,1,2].map(k=>Math.abs(a[1][at+k]-b[1][at+k])));
      maxDistanceError=Math.max(maxDistanceError,distance);maxNormalError=Math.max(maxNormalError,normal);maxColorError=Math.max(maxColorError,color);
      if(a[2][at+2]===1)bodyPixels++;else if(a[0][at+3]>0)objectPixels++;
      if(hint?.[at+3]>0&&a[3][at+2]>0&&a[3][at+2]+1e-4<hint[at+3])globalWinsPixels++;
      mismatches+=Number(!Number.isFinite(distance+normal+color)||distance>1e-4||normal>2e-4||color>.002
        ||a[2][at+2]!==b[2][at+2]||a[2][at+3]!==b[2][at+3]);
    }
    const exact=run.outputs[0].every((bank,i)=>bank.sha256===run.outputs[1][i].sha256);
    if(['disabled','empty','wrong-dimensions'].includes(run.mode)&&!exact)mismatches++;
    if(run.mode==='objects'&&!(objectPixels>0&&bodyPixels>0))mismatches++;
    const counts=run.queryCounts;
    if(!Array.isArray(counts)||counts.length!==2||!counts.every(c=>Number.isSafeInteger(c.local)&&c.local>=0
        &&c.global===fixture.width*fixture.height)||counts[0].local!==fixture.width*fixture.height)throw Error('Complete primary query counts required');
    if(['ground','objects'].includes(run.mode)&&!(counts[1].local<counts[0].local))mismatches++;
    if(['disabled','empty','wrong-dimensions'].includes(run.mode)&&counts[1].local!==counts[0].local)mismatches++;
    if(run.mode==='earlier-global'&&globalWinsPixels===0)mismatches++;
    failures+=mismatches;cases.push({mode:run.mode,mismatches,exact,bodyPixels,objectPixels,globalWinsPixels,
      queryCounts:counts,maxDistanceError,maxNormalError,maxColorError});
  }
  // Positive cases must actually differ; an inert hint that always falls back is not acceptance.
  const active=cases.slice(0,2).every(v=>!v.exact);
  return{primaryConsumerComparisonPassed:failures===0&&active,failures,active,cases,
    sourceViewLifetimeAccepted:false,canonicalF32TieAccepted:false,ordinarySceneAccepted:false,performanceAccepted:false};
}
