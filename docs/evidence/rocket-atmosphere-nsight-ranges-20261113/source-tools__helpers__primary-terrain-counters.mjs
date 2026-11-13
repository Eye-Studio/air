import assert from 'node:assert/strict';

/** QA-only: unused primary UV.zw carry exact half-float integer counters.
 * This changes shader cost, not roots. Never use instrumented timestamps as FPS.
 */
export function instrumentPrimaryTerrainCounters(source,functionRange){
  assert.equal(typeof source,'string');assert.equal(typeof functionRange,'function');
  assert.ok(!source.includes('airTerrainSteps'),'Fresh primary source required');
  const root=functionRange(source,'intersectGlobalReliefDistance');
  assert.ok(root&&source.slice(root.start,root.end)===root.text,'Canonical root function');
  const loop='  for (var i = 0; i < stepLimit; i = i + 1) {';
  assert.equal(root.text.split(loop).length,2,'Unique terrain root loop');
  const instrumented=root.text.replace(loop,loop+'\n    airTerrainSteps += 1.0;\n    if (retryConservative) { airTerrainRetries += 1.0; }');
  let code=source.slice(0,root.start)+instrumented+source.slice(root.end);
  const store='  storePrimaryHit(pixel, hit);';
  assert.equal(code.split(store).length,2,'Unique primary hit store');
  code=code.replace(store,store+`
  // Negative sentinel rejects half-float integer overflow rather than rounding.
  textureStore(gbufHit3, pixel, vec4f(hit.uv,
    select(airTerrainSteps, -1.0, airTerrainSteps > 2048.0),
    select(airTerrainRetries, -1.0, airTerrainRetries > 2048.0)));
`);
  return 'var<private> airTerrainSteps: f32 = 0.0;\nvar<private> airTerrainRetries: f32 = 0.0;\n'+code;
}

export function summarizePrimaryTerrainCounters(values){
  assert.ok(values instanceof Float32Array&&values.length%2===0);
  const histograms=[{},{}],totals=[0,0],maxima=[0,0];let active=0;
  for(let i=0;i<values.length;i+=2){
    for(let c=0;c<2;c++){
      const v=values[i+c];assert.ok(Number.isInteger(v)&&v>=0&&v<=2048,'Finite exact counter');
      histograms[c][v]=(histograms[c][v]??0)+1;totals[c]+=v;maxima[c]=Math.max(maxima[c],v);
    }
    assert.ok(values[i+1]<=values[i],'Retries are a subset of loop iterations');
    if(values[i]>0)active++;
  }
  return {pixels:values.length/2,activePixels:active,steps:{total:totals[0],maximum:maxima[0],histogram:histograms[0]},
    retries:{total:totals[1],maximum:maxima[1],histogram:histograms[1]},
    limits:'Instrumented primary invocation counts, not uninstrumented time or ordinary browser FPS.'};
}
