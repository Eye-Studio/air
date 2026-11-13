/** OFF linear-scatter bookkeeping only. Estimates already contain the x12
 * quadrature weight. No transmission averaging, RNG, reprojection, bindings,
 * generation ownership or temporal/runtime activation is supplied.
 *
 * Reset is applied first. Invalid prior state clears and rejects the incoming
 * sample (unless reset already replaced it). Other invalid/duplicate samples
 * preserve a valid prior state. Addition overflow clears and rejects. complete
 * describes the returned stored state, even when the new sample was rejected.
 */
export function createAtmosphereSolarCycleWGSL() {
  return `
struct SolarCycleState { sum:vec3f, mask:u32, }
struct SolarCycleResult { state:SolarCycleState, mean:vec3f, accepted:bool, complete:bool, }
fn atmosphereSolarCycleFinite(value:vec3f)->bool {
 return all((bitcast<vec3u>(value)&vec3u(0x7f800000u))!=vec3u(0x7f800000u));
}
fn atmosphereSolarCycleResult(state:SolarCycleState,accepted:bool)->SolarCycleResult {
 let count=countOneBits(state.mask);
 var mean=vec3f(0.0);
 if(count>0u){mean=state.sum/f32(count);}
 return SolarCycleResult(state,mean,accepted,state.mask==4095u);
}
fn accumulateAtmosphereSolarStratum(previous:SolarCycleState,estimate:AtmosphereSolarEstimate,
 phase:u32,reset:bool)->SolarCycleResult {
 let empty=SolarCycleState(vec3f(0.0),0u);
 var state=previous;
 if(reset){state=empty;}
 if((state.mask&0xfffff000u)!=0u||!atmosphereSolarCycleFinite(state.sum)
   ||any(state.sum<vec3f(0.0))||(state.mask==0u&&any(state.sum!=vec3f(0.0)))) {
   return atmosphereSolarCycleResult(empty,false);
 }
 if(phase>=12u||!estimate.phaseValid||!atmosphereSolarCycleFinite(estimate.value.scatter)
   ||any(estimate.value.scatter<vec3f(0.0))) {
   return atmosphereSolarCycleResult(state,false);
 }
 let bit=1u<<phase;
 if((state.mask&bit)!=0u){return atmosphereSolarCycleResult(state,false);}
 let sum=state.sum+estimate.value.scatter;
 if(!atmosphereSolarCycleFinite(sum)||any(sum<vec3f(0.0))) {
   return atmosphereSolarCycleResult(empty,false);
 }
 return atmosphereSolarCycleResult(SolarCycleState(sum,state.mask|bit),true);
}
`;
}
