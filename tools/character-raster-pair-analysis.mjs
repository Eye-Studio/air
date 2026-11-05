const half = word => { const s = word & 32768 ? -1 : 1, e = word >>> 10 & 31, m = word & 1023; return s * (e === 31 ? m ? NaN : Infinity : e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24); };
const floats = bank => bank.format === 'rgba32float' ? new Float32Array(bank.bytes.buffer,bank.bytes.byteOffset,bank.bytes.byteLength/4) : Float32Array.from(new Uint16Array(bank.bytes.buffer,bank.bytes.byteOffset,bank.bytes.byteLength/2), half);
export function compareRasterBanks(a, b, width, height, eyeCount = 1) {
  if (![1,2].includes(eyeCount) || !Number.isSafeInteger(width) || width < 1 || width % eyeCount
    || !Number.isSafeInteger(height) || height < 1) throw Error('Valid raster dimensions/eye count required');
  const left = a.map(floats), right = b.map(floats);
  const eyes = Array.from({length:eyeCount},()=>({coverage:0,failures:0,covered:0,moving:0}));
  let coverage = 0, failures = 0, covered = 0, moving = 0;
  const maximum = { hdr: 0, distance: 0, normal: 0, motion: 0 };
  for (let p = 0; p < width * height; p++) {
    const eye = eyes[Math.floor((p % width) / (width / eyeCount))];
    let finite = true;
    for(let bank=0;bank<3;bank++)for(let k=0;k<4;k++) finite &&= Number.isFinite(left[bank][p*4+k])&&Number.isFinite(right[bank][p*4+k]);
    if(!finite){failures++;eye.failures++;continue;}
    const at = p * 4, ca = left[1][at+3] > 0, cb = right[1][at+3] > 0;
    coverage += Number(ca !== cb);
    eye.coverage += Number(ca !== cb);
    if (!ca || !cb) continue;
    covered++; eye.covered++; let failed = false;
    for (let k = 0; k < 4; k++) {
      const error = Math.abs(left[0][at+k] - right[0][at+k]);
      maximum.hdr = Math.max(maximum.hdr, error);
      failed ||= !Number.isFinite(error) || error > .002 + .002 * Math.abs(left[0][at+k]);
    }
    const distance = Math.abs(left[1][at+3] - right[1][at+3]);
    const normal = Math.hypot(...[0,1,2].map(k => left[1][at+k] - right[1][at+k]));
    const motion = Math.hypot(...[0,1].map(k => left[2][at+k] - right[2][at+k]));
    maximum.distance = Math.max(maximum.distance, distance); maximum.normal = Math.max(maximum.normal, normal); maximum.motion = Math.max(maximum.motion, motion);
    const isMoving = Number(Math.hypot(left[2][at], left[2][at+1]) > .02);
    moving += isMoving; eye.moving += isMoving;
    failed ||= !Number.isFinite(distance+normal+motion) || distance > 1e-4 || normal > 2e-4 || motion > .02
      || left[2][at+2] !== right[2][at+2] || left[2][at+3] !== right[2][at+3];
    failures += Number(failed);
    eye.failures += Number(failed);
  }
  const eyesPassed = eyes.every(eye => eye.coverage === 0 && eye.failures === 0
    && (eyeCount === 1 || (eye.covered >= 50 && eye.moving >= 50)));
  return { passed: coverage === 0 && failures === 0 && covered > 100 && moving > 100 && eyesPassed,
    coverage, failures, covered, moving, maximum, eyes };
}

export async function analyzeCharacterRasterPair(report, inputSha256) {
  if(report?.inputSha256!==inputSha256||!/^[0-9a-f]{64}$/.test(inputSha256)||report.width!==128||report.height!==128
    ||report.vertices!==65691||report.triangles!==94800||report.rows?.length!==12||report.errors?.length!==0
    ||report.retirement?.ownedDestroyed!==true||report.retirement?.deviceDestroyed!==true) throw Error('Complete bound authored-raster report required');
  const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
  async function decode(banks) {
    if(banks?.length!==3)throw Error('Three raw MRT banks required');
    const result=[];
    for(let i=0;i<3;i++) {
      const bank=banks[i],format=i===1?'rgba32float':'rgba16float',length=128*128*(i===1?16:8);
      if(bank.format!==format||typeof bank.base64!=='string'||bank.base64.length>length*2)throw Error('Invalid MRT bank format/size');
      const bytes=Uint8Array.from(atob(bank.base64),c=>c.charCodeAt(0));
      if(bytes.length!==length||await sha(bytes)!==bank.sha256)throw Error('Raw MRT bank digest mismatch');
      result.push({format,bytes});
    }
    return result;
  }
  const cases=[],references=new Map();
  for(const layout of ['mono','stereo'])for(const name of ['idle','run','run-turn','jump']) {
    const rows=report.rows.filter(r=>r.layout===layout&&r.name===name&&r.outputs?.length===3&&!r.control);
    if(rows.length!==1||rows[0].status!==0)throw Error('Unique executed positive raster case required');
    const row=rows[0],banks=await Promise.all(row.outputs.map(decode));
    const eyeCount=layout==='stereo'?2:1;
    const parity=compareRasterBanks(banks[0],banks[1],128,128,eyeCount),fallback=compareRasterBanks(banks[0],banks[2],128,128,eyeCount);
    const exactFallback=row.outputs[0].every((b,i)=>b.sha256===row.outputs[2][i].sha256);
    references.set(layout+'/'+name,banks[0]);
    cases.push({layout,name,parity,fallback,exactFallback});
  }
  const controls=[];
  for(const control of ['current','previous','previous-stream']) {
    const rows=report.rows.filter(r=>r.control===control&&r.layout==='stereo'&&r.name==='run-turn');
    if(rows.length!==1)throw Error('Complete contrast inventory required');
    const comparison=compareRasterBanks(references.get('stereo/run-turn'),await decode(rows[0].outputs),128,128,2);
    controls.push({control,comparison,rejected:!comparison.passed&&(control==='current'?comparison.coverage>0:
      comparison.coverage===0&&comparison.maximum.motion>.02)});
  }
  const witnesses=report.rows.filter(r=>r.occlusionGeometry);
  if(witnesses.length!==1||witnesses[0].layout!=='stereo'||witnesses[0].name!=='run-turn')throw Error('Bound stereo/run-turn occlusion witness required');
  const raw=await decode(witnesses[0].occlusionGeometry),reference=references.get('stereo/run-turn');
  const unoccluded=raw.map(floats),occluded=reference.map(floats);
  const occlusionEyes=Array.from({length:2},()=>({removed:0,retained:0,failures:0}));
  for(let p=0;p<128*128;p++) {
    const x=p%128,y=Math.floor(p/128),eye=occlusionEyes[Math.floor(x/64)],at=p*4;
    let finite=true;
    for(let bank=0;bank<3;bank++)for(let k=0;k<4;k++)finite&&=Number.isFinite(unoccluded[bank][at+k])&&Number.isFinite(occluded[bank][at+k]);
    if(!finite){eye.failures++;continue;}
    const before=unoccluded[1][at+3]>0,after=occluded[1][at+3]>0;
    if(after&&!before)eye.failures++;
    if(before&&!after){eye.removed++;if(!(x%64<32&&y>=58&&y<71))eye.failures++;}
    if(before&&after)eye.retained++;
  }
  const occludedPixels=occlusionEyes.reduce((sum,eye)=>sum+eye.removed,0);
  const occlusion={passed:occludedPixels>=50&&occlusionEyes.every(eye=>eye.failures===0&&eye.retained>=50),eyes:occlusionEyes};
  return{rasterPairPassed:cases.every(c=>c.parity.passed&&c.fallback.passed&&c.exactFallback&&c.parity.moving>100)&&controls.every(c=>c.rejected)&&occlusion.passed,
    cases,controls,occludedPixels,occlusion,worldTransportAccepted:false,shadowAccepted:false,performanceAccepted:false,defaultAccepted:false};
}
