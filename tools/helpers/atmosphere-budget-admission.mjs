/** Necessary host admission only, not proof that a pipeline applied the budget. */
export function requireAtmosphereBudgetModule(scope,requested){
  if(typeof requested!=='boolean')throw TypeError('Explicit atmosphere budget request required');
  if(requested&&typeof scope?.EngineAtmosphereQueryBudget?.build!=='function')
    throw Error('Requested atmosphereQueryBudget is unsupported by selected source host; refusing ignored QA option');
}
