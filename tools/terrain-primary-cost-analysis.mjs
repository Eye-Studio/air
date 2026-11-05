import{createHash}from'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const median=values=>{const v=[...values].sort((a,b)=>a-b);return v[Math.floor(v.length/2)];};
const p95=values=>{const v=[...values].sort((a,b)=>a-b);return v[Math.ceil(v.length*.95)-1];};
const gcd=(a,b)=>{while(b){const r=a%b;a=b;b=r;}return a;};
export function analyzeTerrainPrimaryCost(report,inputBytes,globalBytes){
  const fixture=JSON.parse(new TextDecoder().decode(inputBytes));
  if(report?.measurementCompleted!==true||report.inputSha256!==sha(inputBytes)||report.globalSha256!==sha(globalBytes)
      ||fixture.width!==768||fixture.height!==432||fixture.patch?.mesh?.triangleCount!==131072
      ||fixture.queryInstrumentation!==false||/atomicAdd|queryCounts/.test(fixture.canonical+fixture.candidate)
      ||report.queryInstrumentation!==false||report.width!==768||report.height!==432||report.triangles!==131072
      ||!Array.isArray(report.errors)||report.errors.length||report.finalBytes?.producer!==0||report.finalBytes?.mesh!==0
      ||report.protocol?.samplesPerArm!==21||report.protocol.warmupSubmissions!==6||report.protocol.order!=='alternating-pairs'
      ||report.protocol.includesProducer!==true||report.protocol.timestampUnit!=='nanoseconds'
      ||report.protocol.minimumGain!==.05||report.protocol.minimumPositivePairs!==17||report.protocol.p95RatioLimit!==1.05
      ||JSON.stringify(report.scenarios?.map(v=>v.mode))!=='["ground","objects"]')throw Error('Complete bound counter-free cost report required');
  const scenarios=[];
  for(const scenario of report.scenarios){
    if(!Array.isArray(scenario.samples)||scenario.samples.length!==42||scenario.quality?.length!==2)throw Error('Complete paired samples and quality captures required');
    let quantum=0n;
    const pairs=new Map(),times={baseline:[],candidate:[],prepass:[],cpuBaseline:[],cpuCandidate:[]};
    for(let i=0;i<42;i++){
      const s=scenario.samples[i],pair=Math.floor(i/2),expected=pair%2?i%2===0:i%2===1;
      if(s.pair!==pair||s.candidate!==expected||!Array.isArray(s.timestamps)||s.timestamps.length!==3
          ||!s.timestamps.every(v=>typeof v==='string'&&/^\d+$/.test(v)))throw Error('Timestamp pair identity/order mismatch');
      const[start,end,middle]=s.timestamps.map(BigInt),total=end-start,prepass=middle-start;
      if(total<=0n||prepass<0n||prepass>total||total>10000000000n||!Number.isFinite(s.cpuEncodeMs)||s.cpuEncodeMs<0)
        throw Error('Invalid bounded GPU timestamps');
      const totalMs=Number(total)/1e6,prepassMs=Number(prepass)/1e6;
      if(![s.totalMs,s.prepassMs,s.traceMs].every(Number.isFinite)||Math.abs(s.totalMs-totalMs)>1e-9||Math.abs(s.prepassMs-prepassMs)>1e-9||Math.abs(s.traceMs-(totalMs-prepassMs))>1e-9)throw Error('Derived timestamp metrics mismatch');
      quantum=gcd(quantum,total);if(prepass)quantum=gcd(quantum,prepass);
      const p=pairs.get(pair)??{};p[s.candidate?'candidate':'baseline']=totalMs;pairs.set(pair,p);
      times[s.candidate?'candidate':'baseline'].push(totalMs);times[s.candidate?'cpuCandidate':'cpuBaseline'].push(s.cpuEncodeMs);
      if(s.candidate)times.prepass.push(prepassMs);
    }
    const captures=scenario.quality;
    for(const capture of captures){
      if(capture.banks?.length!==4||!capture.banks.every((bank,i)=>/^[0-9a-f]{64}$/.test(bank.sha256)
          &&bank.wordCount===768*432*(i===0?4:2)))throw Error('Complete full-image bank hashes required');
    }
    // Exact full-bank hashes also cover reflectivity, roughness, emission and UV,
    // which are not all part of the geometry/RGB numerical loop in the runner.
    const materialBanksExact=captures[0].banks.slice(1).every((bank,i)=>bank.sha256===captures[1].banks[i+1].sha256);
    const geometryChanged=captures[0].banks[0].sha256!==captures[1].banks[0].sha256;
    const quality=scenario.mismatches===0&&scenario.firstMismatch===null&&Number.isFinite(scenario.maxDistanceError)
      &&scenario.maxDistanceError<=1e-4&&Number.isFinite(scenario.maxNormalError)&&scenario.maxNormalError<=2e-4
      &&Number.isFinite(scenario.maxColorError)&&scenario.maxColorError<=.002&&materialBanksExact&&geometryChanged;
    const gains=[...pairs.values()].map(p=>1-p.candidate/p.baseline),positivePairs=gains.filter(v=>v>0).length;
    const baseline=median(times.baseline),candidate=median(times.candidate),gain=1-candidate/baseline;
    const pairedGain=median(gains),quantumMs=Number(quantum)/1e6;
    const costPassed=gain>=.05&&pairedGain>=.05&&positivePairs>=17&&p95(times.candidate)<=1.05*p95(times.baseline)
      &&baseline-candidate>=4*quantumMs;
    scenarios.push({mode:scenario.mode,qualityPassed:quality,materialBanksExact,geometryChanged,baselineMedianMs:baseline,candidateMedianMs:candidate,
      candidatePrepassMedianMs:median(times.prepass),gain,pairedGain,positivePairs,baselineP95Ms:p95(times.baseline),candidateP95Ms:p95(times.candidate),
      cpuEncodeBaselineMedianMs:median(times.cpuBaseline),cpuEncodeCandidateMedianMs:median(times.cpuCandidate),timestampQuantumUpperBoundMs:quantumMs,costPassed});
  }
  const objectMetadataChanged=report.scenarios[0].quality[0].banks[2].sha256!==report.scenarios[1].quality[0].banks[2].sha256;
  return{componentCostGatePassed:objectMetadataChanged&&scenarios.every(s=>s.qualityPassed&&s.costPassed),objectMetadataChanged,scenarios,
    wholeFramePerformanceAccepted:false,ordinarySceneAccepted:false,sourceViewLifetimeAccepted:false};
}
