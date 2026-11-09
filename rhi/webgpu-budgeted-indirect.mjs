import {createWebGPUIndirectContinuation} from './webgpu-indirect-continuation.mjs';
import {specializeIndirectSampleBudget} from '../shaders/webgpu/indirect-sample-budget.mjs';
import {specializeIndirectLaneOrder} from '../shaders/webgpu/indirect-lane-order.mjs';

/** Explicit low-sample estimator. No default scene activation or denoising.
 * Four-sample mode forwards the exact existing compile requests unchanged. */
export function createWebGPUBudgetedIndirect({sampleCount=4,laneOrder='pixel',compile,...options}={}){
  if(![1,2,4].includes(sampleCount)||typeof compile!=='function'||!['pixel','sample'].includes(laneOrder)
    ||(laneOrder==='sample'&&sampleCount!==4))
    throw TypeError('Indirect sample count 1/2/4 and compiler required');
  return createWebGPUIndirectContinuation({...options,compile:request=>{
    const budget=specializeIndirectSampleBudget(request,sampleCount);
    return compile(laneOrder==='sample'?specializeIndirectLaneOrder(budget):budget);
  }});
}
