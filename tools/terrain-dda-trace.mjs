const PIN = 0xbbbd7b83;
const START = '/*terrainDdaTrace:start*/';
const END = '/*terrainDdaTrace:end*/';
const mark = text => START + text + END;
const GLOBALS = `
var<private> terrainDdaTraceRayIndex: u32;
var<private> terrainDdaTraceCount: u32;
var<private> terrainDdaTraceWinner: u32;
var<private> terrainDdaTraceOverflow: u32;

fn terrainDdaTraceBase() -> u32 {
  let size = arrayLength(&terrainDdaTrace);
  if (TERRAIN_DDA_TRACE_ROWS_PER_RAY < 3u || TERRAIN_DDA_TRACE_ROWS_PER_RAY > size) { return 0xffffffffu; }
  if (terrainDdaTraceRayIndex >= size / TERRAIN_DDA_TRACE_ROWS_PER_RAY) { return 0xffffffffu; }
  return terrainDdaTraceRayIndex * TERRAIN_DDA_TRACE_ROWS_PER_RAY;
}
fn terrainDdaTraceStop(reason: u32) {
  let base = terrainDdaTraceBase();
  let stored = min(terrainDdaTraceCount, TERRAIN_DDA_TRACE_ROWS_PER_RAY / 3u);
  if (base == 0xffffffffu || stored == 0u) { return; }
  let at = base + (stored - 1u) * 3u + 2u;
  var flags = terrainDdaTrace[at];
  flags.y = reason;
  flags.z = terrainDdaTraceOverflow;
  terrainDdaTrace[at] = flags;
}
fn terrainDdaTraceStep(i: i32, j: i32, step: i32,
  t0: f32, t1: f32, tCross: f32, bestT: f32, found: bool) {
  let index = terrainDdaTraceCount;
  terrainDdaTraceCount += 1u;
  let base = terrainDdaTraceBase();
  if (base == 0xffffffffu || index >= TERRAIN_DDA_TRACE_ROWS_PER_RAY / 3u) {
    terrainDdaTraceOverflow = 1u;
    terrainDdaTraceStop(0u);
    return;
  }
  let at = base + index * 3u;
  terrainDdaTrace[at] = vec4u(bitcast<u32>(i), bitcast<u32>(j), u32(step), terrainDdaTraceWinner);
  terrainDdaTrace[at + 1u] = bitcast<vec4u>(vec4f(t0, t1, tCross, bestT));
  terrainDdaTrace[at + 2u] = vec4u(select(0u, 1u, found), 0u, terrainDdaTraceOverflow, 0xdda01234u);
}
`;

/** Strict single-function instrumentation, not a DDA/normal/predicate change.
 * Caller declares terrainDdaTrace: array<vec4u> and the u32 constant
 * TERRAIN_DDA_TRACE_ROWS_PER_RAY. Before EACH query set RayIndex, Count=0u,
 * Winner=0xffffffffu, Overflow=0u. Count is attempted STEPS, not vec4 rows.
 * Overflow is a hard invalid diagnostic even if some rows were written.
 * No-step early returns have no row/stop record; Count=0 distinguishes them.
 */
export function instrumentTerrainDdaTrace(functionText) {
  if (typeof functionText !== 'string' || functionText.length > 16384
      || !functionText.startsWith('fn intersectTerrainPatchLocalAt(')
      || (functionText.match(/\bfn\s/g) || []).length !== 1
      || functionText.includes('terrainDdaTrace')) throw Error('Canonical single DDA function required');
  let hash = 2166136261;
  for (const c of functionText) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== PIN) throw Error('Canonical DDA source drift');
  let text = functionText;
  const addAfter = (anchor, added) => {
    if (text.split(anchor).length !== 2) throw Error('DDA trace anchor drift');
    text = text.replace(anchor, anchor + mark(added));
  };
  addAfter('  let maxSteps = 2 * cells + 8;', '\n  var terrainDdaTraceStopReason = 0u;');
  addAfter('      bestT = t0;', '\n      terrainDdaTraceWinner = u32(2 * (j * cells + i));');
  addAfter('      bestT = t1;', '\n      terrainDdaTraceWinner = u32(2 * (j * cells + i) + 1);');
  addAfter('    let tCross = min(tNextI, tNextJ);',
    '\n    terrainDdaTraceStep(i, j, step, t0, t1, tCross, bestT, found);');
  for (const [condition, reason] of [
    ['found && bestT <= tCross', 1], ['tCross > clip.y + 1.0e-12', 2],
    ['i < 0 || i >= cells || j < 0 || j >= cells', 3],
  ]) {
    addAfter(`    if (${condition}) { `,
      `terrainDdaTraceStopReason = ${reason}u; terrainDdaTraceStop(${reason}u); `);
  }
  const anchor = '  if (!found) { return vec4f(-1.0); }';
  if (text.split(anchor).length !== 2) throw Error('DDA trace return drift');
  text = text.replace(anchor, mark('  if (terrainDdaTraceStopReason == 0u) { terrainDdaTraceStop(4u); }\n') + anchor);
  const layout = Object.freeze({ rowsPerStep: 3, countUnit: 'steps', winnerMiss: 0xffffffff,
    marker: 0xdda01234, capacitySteps: 'floor(TERRAIN_DDA_TRACE_ROWS_PER_RAY / 3)',
    rows: Object.freeze(['iBits,jBits,step,winnerOriginalTriangle', 't0Bits,t1Bits,tCrossBits,bestTBits', 'found,stopReason,overflow,marker']),
    stopReasons: Object.freeze({ continuing: 0, foundBeforeCross: 1, outsideClip: 2, leftGrid: 3, loopLimit: 4 }),
    reset: 'terrainDdaTraceRayIndex=rayIndex; terrainDdaTraceCount=0u; terrainDdaTraceWinner=0xffffffffu; terrainDdaTraceOverflow=0u;',
    note: 'Winner is cumulative after both original leaf comparisons; normals remain solely in the unchanged function result. Reject any overflow. No-step returns emit no rows.' });
  return { text, globals: GLOBALS, layout };
}
