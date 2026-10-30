# Resumable Relief Traversal: Private Precursor

Cost decision: docs/queued-relief-2026-10-30.md. Queue/cursor path CLOSED and
NOT accepted: original scalar is faster. Do not integrate unchanged or treat
the cursor's favorable comparison as an engine optimization.

Motivation/evidence: specular-traversal-diagnostics-2026-10-30.md. Logical loop
allocation is not proof of actual hardware warp occupancy or performance.

Source: tools/candidates/resumable-global-relief.mjs derives the pinned scalar
intersectGlobalReliefDistance into beginGlobalReliefTrace and one canonical
advanceGlobalReliefTrace. Original public signature drains the cursor. This is
TOOLS ONLY: no ordinary source, pipeline, settings, dispatch or binding change.

Cursor retains tEnter/tExit, rdLen, tangentSpeed, t, f, full trace.xyzw, retry
flag, iteration/limit, result/status. Status0 is active,1 hit,2 miss. Initial
field evaluation is unchanged. A conservative retry consumes one original loop
iteration but preserves t/f/trace. Exhaustion may need one final cheap advance
to set terminal status; it never samples again or increases the192/1024 budget.
Terminal advances are idempotent. The cursor is function-private, including its
bool: it is NOT a storage/host ABI and cannot be copied blindly into a buffer.

Three focused tests pass: exact source scope/drift guard, actual extracted
canonical sample/root sequence through four yield quanta across12cases, complete
Expand Naga. Cases include initial hits, invalid shell/ray, tolerance, bracket,
overrelax/conservative retry, signed oscillatory field and budget exhaustion.
These CPU scalar stubs and Naga are NOT actual GPU root/precision/quality/FPS.
Real v3/v4 point/parent composition, seams and actual GPU bits remain open.

## Independent Decomposition

Codex Archimedes reviewed RHI/native contracts, no edits. Current browser scene
uses seven scene storage bindings plus transport scratch:8, the default limit.
Do not add a ninth queue buffer without an explicit reduced stage layout and
shared capability contract. Snapshot native still lacks global-relief binding18;
that parity gap is not spare capacity for future common design.

First scheduling candidate:64lanes own a disjoint256pixel region, claim pixels
from a workgroup-local atomic counter initialized before one UNIFORM barrier.
Each lane advances one resumable step privately, finishes its complete trace,
then claims another ray. No barriers inside the divergent loop, no lane-to-lane
state exchange, no pad/base atomic reinterpretation and no storage ABI shortcut.
A queue wrapped around an unchanged monolithic inner root loop is not evidence
that per-warp divergence was resolved; the step precursor exists for this reason.

Only Expand's group mapping/grid may change, on BOTH hosts, with edge/view/tile
ownership tests before GPU admission. Fourfold fewer groups is not fourfold
fewer dispatch calls. Preserve primitive/explicit-patch priority, nearest-hit
ties, all terrain roots, material evaluation and normal reconstruction: a
finished terrain cursor is not a finished traceScene. Fewer groups/register
pressure/scattered access/local tails can still make the candidate slower.

Acceptance still needs actual GPU root controls, pixel mapping/poison ownership,
same immutable relief frame, before-scratch-reuse completion, resize/menu abort,
browser/native resource checks and full image plus matched A/B/A frame timing.
No default promotion or performance result exists for this precursor.

## Actual Standalone GPU Gate V1

tools/resumable-relief-fixture.mjs and tests/resumable-relief-gpu.html compare
the same untouched packet on both pipelines, with poisoned outputs, four yield
quanta, a deliberately one-advance control, then repaired inputs. Sources use
the actual shared relief and shell helpers. Real nodes are SHA-verified from
the existing513x513 Copernicus DSM window; the planetary parent is synthetic100m,
NOT the streamed ordinary ETOPO composition. No download/global data cook.

Executed RTX3060Ti Chrome:1440rays x6scenarios =8640comparisons. Parentv1,
flatv3,ridgev3,overlapv4,separatev4 have0differences. Real DSM has4differences:
the SAME one ray at quanta1/7/32/128, root122.27299499511719 vs122.27300262451172,
delta0.00000762939453125m (1ULP), querycount33 unchanged. All query counts across
the whole gate agree. Repair retains the same4root-bit differences; controls
change4756cases; errors empty. Strict status is FAIL, preserved, not relabelled
as a bit-exact success. This is tiny relative to the existing0.05m root tolerance,
but does NOT prove sample positions/field bits or universal GPU equivalence.
No production promotion or FPS result follows. Further scheduling must retain
this known rounding limit and its own actual GPU/image/performance gates.

Evidence in coordinator ROOT docs/evidence/planet-regression-isolation-2026-10-30/
resumable-relief-v1-report.json,errors.json and.jpg. Targeted15tests including
full fixture Naga and mocked manual-runner controls pass. Agent Archimedes owns
the runner/test; coordinator owns the generator and integration. Subsequent
runner changes retain strict root/query bit comparison while reporting numeric
deltas and explicit per-arm dispatch ownership for the queued candidate.
