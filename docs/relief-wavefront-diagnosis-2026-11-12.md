# Adaptive GPU Relief: Rejected Cell Tightening

## Actual GPU Result

Optional QA only; no renderer defaults or production shaders changed.
`AIR_RELIEF_WAVEFRONT=1 AIR_RELIEF_CELL=1` with
`tools/relief-split-gpu.mjs` executed on NVIDIA RTX3060Ti, owned PID17984,
terminal0, 29.081s wall. Archive `evidence/relief-cell-gpu-20261112.zip`
retains generated WGSL, diagnostics, raw input/work/timestamp batches and report.

Candidate `relief-cell-bounds.mjs` reads four AHE1 leaves when both coordinate
axes stay in a single cell, bounds source mix using the existing uniform
rounding reserve, and intersects with the previous conservative enclosure.
Unsupported coordinates/cell crossings fall back without narrowing. This is
sample-qualified experimental arithmetic, NOT a continuous enclosure proof.

All9575 available reference scalar samples remain enclosed in five fixed
batches. Adaptive273rays still exhaust34944queries across19batches; none clear.
Summed GPU timestamp intervals162.071ms versus previous135.791ms. These are
sequential workload measurements, NOT controlled warm-clock A/B frame timing.
Largest pipeline preparation12.926s; no acceptable startup/FPS claim. REJECTED.
25 focused Node tests pass; they do not independently certify new arithmetic.

## Independent Diagnosis

Reused Codex worker Popper performed read-only source/output inspection, no GPU
job. Its CPU replay through the SAME FIFO scheduler returned273clear/12237queries,
max49/ray, matching prior CPU qualification. This worker report rules out a
simple FIFO-versus-depth-first explanation, but is not GPU clearance proof.

Saved baseline GPU outputs contain2457parent-stage failures,4174compose failures,
7686positive bounds and20627valid zero-straddling bounds. All273rays exhaust128
queries while unresolved leaves remain33.5..67.1m wide, before minSpan.25m.

Witness baseline batch17,row0,ray105,time approximately5969.657..6036.731:
CPU parent340.744..344.172/field3.830..6.104; GPU parent336.227..350.513/
field-0.321..9.071 (worker numerical comparison). GPU coordinate reserves and
cell-wide extrema are conservative but substantially looser. GPU atan reserve
2^-8 differs from CPU2^-10; GPU asin also expands inherited interval by its
whole width. Neither difference may be removed without a justified replacement.

## Next Gate

For saved witness segments dump parent coordinates, texel rectangle, raw extrema,
fine blend weights, hierarchy visits and explicit compose rejection reasons.
Separate coordinate uncertainty from sampler/weight inflation. Do not repeat
the unchanged cell candidate, raise budgets, weaken reserves, omit DEM or ship
this workload. Full original goal and actual Rocket FPS regression remain open.

## Parent Diagnostic GPU Capture

Actual RTX3060Ti PID27252 terminal0/21.859s, no device/validation errors.
`AIR_RELIEF_DIAG=1` emits a separately tagged DIAG record, never a usable field.
160 saved problematic baseline segments across batches0/6/12/17/18; archive
`evidence/relief-parent-diagnostic-20261112.zip` preserves input/raw output/WGSL.
48 have invalid parent coordinates;112 span multiple cells; zero hierarchy
global fallbacks. None qualifies for the single-cell shortcut.

Baseline batch17,row0/ray105 (67.075m interval): x1079.2766..1079.3007,
rawY400.0712..403.4292, latitude22.6792..23.2374degrees,
longitude-0.03558..-0.03489degrees. Raw parent extrema333.0695..355.4004,
coarse333.0259..355.4440, final parent336.2267..350.5133.
Hierarchy reports complete1/83visits: not a traversal-budget fallback.

This localizes inflation to latitude/normalization/asin propagation before
height reduction. `airIvPointAtan` uses relative2^-8 to cover source AND bound
atan error; `airParentAsin` expands by the whole inherited width, including
input variation. Next derive a safe endpoint error estimate with explicit
WGSL ULP/FTZ assumptions, then replay these exact witnesses. Do not simply
copy the narrower CPU constant or remove the inherited reserve.
