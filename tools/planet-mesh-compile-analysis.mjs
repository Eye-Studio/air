import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Pipeline validation and startup cost are distinct gates. A successful
 * createComputePipelineAsync must never turn an over-budget result green.
 */
export function analyzePlanetMeshCompile(fixtureBytes, report) {
  const errors=[];
  let fixture;
  try{fixture=JSON.parse(new TextDecoder().decode(fixtureBytes));}catch{errors.push('Invalid fixture JSON');}
  const hash=createHash('sha256').update(fixtureBytes).digest('hex');
  const pass=fixture?.passes?.[0],result=report?.results?.[0];
  if(!Array.isArray(fixture?.passes)||fixture.passes.length!==1||pass?.id!=='exclusive-mesh'
    ||typeof pass?.code!=='string'||createHash('sha256').update(pass?.code??'').digest('hex')!==pass?.sha256)errors.push('Fixture shader identity');
  if(report?.status!=='PASS'||!Array.isArray(report?.errors)||report.errors.length
    ||!Array.isArray(report?.results)||report.results.length!==1)errors.push('Pipeline completion/validation');
  if(report?.fixtureSHA256!==hash||report?.revision!==fixture?.revision
    ||!isDeepStrictEqual(report?.params,fixture?.params)||result?.id!==pass?.id
    ||result?.sha256!==pass?.sha256||result?.bytes!==pass?.code?.length)errors.push('GPU report identity');
  if(!Number.isFinite(result?.totalMs)||result.totalMs<=0||!Number.isFinite(result?.semanticMs)
    ||result.semanticMs<0||result.semanticMs>result.totalMs)errors.push('Invalid elapsed time');
  const valid=errors.length===0,within=valid&&result.totalMs<=5000;
  return {status:!valid?'INVALID_EVIDENCE':within?'CONTINUE_CANDIDATE':'REJECTED_COST',
    pipelineValidation:valid?'PASS':'FAIL',compileCost:within?'PASS':'FAIL',limitMs:5000,
    totalMs:result?.totalMs??null,semanticMs:result?.semanticMs??null,fixtureSHA256:hash,
    shaderSHA256:pass?.sha256??null,adapter:report?.adapter??null,errors,
    scope:'One full production pipeline creation; cache uncontrolled. No dispatch, controlled historical comparison, image, FPS or host-bank admission.'};
}
