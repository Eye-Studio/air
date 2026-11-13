/** Run every cleanup step in order. A wrapper distinguishes no primary failure
 * from JavaScript's legal `throw undefined`; original rejection values survive.
 */
export async function runRhiQaCleanup(tasks, primaryFailure = null) {
  if (!Array.isArray(tasks) || !tasks.every(task => typeof task === 'function'))
    throw TypeError('Cleanup tasks must be functions');
  if (primaryFailure !== null && (typeof primaryFailure !== 'object'
    || !Object.hasOwn(primaryFailure, 'error'))) throw TypeError('Primary failure wrapper required');
  const failures = primaryFailure === null ? [] : [primaryFailure.error];
  for (const task of [...tasks]) {
    try { await task(); } catch (error) { failures.push(error); }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures,
    primaryFailure === null ? 'RHI QA cleanup failed' : 'RHI QA failed; cleanup also failed',
    primaryFailure === null ? undefined : { cause: primaryFailure.error });
}
