# Finite-primary volume demand: implementation and qualification protocol

Distinct work-elimination candidate after the REJECTED uncapped volume run:
aerial-volume-cost-result-2026-11-13.md. No resolution, coverage, far-distance,
lighting, quadrature, source energy, fallback or quality-threshold changes.

## Implementation

`shaders/webgpu/aerial-volume-demand.mjs` wraps the authenticated volume factory.
A separate small pass reads CURRENT metric primary distances. Each column scans
the conservative union of all pixels that can reference its spatial node; stores
maximum required depth prefix in an r32uint2D texture. Missing depth means0.
Both spatial corners and the upper depth bracket are included. Ring endpoints
may over-cover; no sky leader suppresses neighboring surface demand.

Producer clears EACH validity marker BEFORE applying the demand bound. Skipped
nodes cannot retain prior-frame transport. Resolve is byte-identical to the
previous volume; integration function bodies are unchanged. Separate passes:
demand ->producer ->resolve. Owner `rhi/webgpu-aerial-volume-demand.mjs` budgets
both textures, serializes eyes and requires fenced resize/disposal. No ninth
SSBO; demand/producer each use2storage textures, resolve7. Tests also require
the extra pipeline to finish before publishing its associated producer.

## Admitted numeric domain

Optimization admits32depth segments, far1000000m, scale1m, tile<=32 and view axes
<=65536pixels; other profiles conservatively request FULL work, not lower quality.
Current trial remains16pixel tiles,32segments,1000000m,1m,64MiB.

For spatial support let E=viewSize-1<=65535, K=gridSize-1<=E, p an exact pixel
integer. Resolve computes f32((p/E)*K). Set u=2^-23 and conservatively allow
ULP(q)<=2u*abs(q), including binade boundaries. Division error<=2.5ULP is then
bounded by5u relative; adjacent-F32 multiplication rounding is bounded by2u.
Their combined error is <=(1+5u)*(1+2u)-1<8u. Mapping back to pixels gives
absolute error <8u*65535<.063pixel. Zero/singleton axes are
explicitly exact. Integer support products <=65535^2 fit u32. Outward-rounded
integer endpoints expanded by2pixels therefore cover every possibly touched
spatial corner. This bound does not rely on a sampled viewport sweep.

Depth expression is extracted verbatim from resolve. In the admitted profile,
normal log/divide/multiply error is far below1slice. For the log branch, the
division-by-scale and addition perturb the positive log argument by<=8u relative;
its log changes by<9u absolute. Builtin log contributes at most4u absolute near1,
or6u*14 absolute over the admitted log range. Scaling by32/logRange (<2.5), plus
the final division/multiplication roundings (<8u*33), gives <500u<2^-10 slice
error per evaluation. The small-x five-term polynomial has truncation<=x^6/6,
no near-zero subtraction, and a generous64u relative arithmetic allowance; its
normalized error is smaller. Tiny/subnormal distances remain in the first bracket.
These deliberately loose bounds cover independent evaluations, not bit equality.
One EXTRA
slice beyond the upper bracket covers independent allowed f32 evaluation errors
between passes. This safety over-cover is not depth cutoff/quality tuning.
Other depth profiles bypass culling. Accuracy source: W3C WGSL2026-11-06,
https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy (arithmetic
and log accuracy tables). This is a derivation under that operation contract,
not GPU/CPU bit equality or a scene visibility/radiance certificate.

## Existing narrow checks

24actual Naga full/pruned modules PASS across relief/cloud variants. Resolve
and quadrature identity tests PASS. Actual RTX demand shader versus independent
all-pixel GPU corner oracle:7controls PASS, no missed nodes, no errors. Covers
single/odd/full-size views, sky-neighbor and eye offset, invalid distances, far
endpoint, full-work domain fallback. Sparse513x321 control requests32nodes vs
22869unculled (brute mandatory28; extra slice deliberately over-covers). This is
NOT a game-scene speed result. First oracle constructor conversion error retained;
fixed only the oracle, then added numeric guard before the final capture.
All3attempts retained in docs/evidence/aerial-volume-demand-coverage-20261113/capture.zip,
35000bytes/SHA256c81b5da29b78b7fa1f9a2ca40f884fd52f79cc494df6fe1e4a81178cbea1b4ac.

## First full-RHI trial (predeclared)

Use sourceRoot9516f7a29 plus explicitly captured seven QA source files. New
AIR_ROCKET_AERIAL_VOLUME_DEMAND=1 is exclusive with unrelated probes and requires
AIR_ROCKET_AERIAL_VOLUME=1 plus either isolated HDR or COST+POST_COST_HDR. Combined
cost+freshHDR saves a second long unchanged startup; no gate is skipped.
The prior qualified uncapped HDR archive pins unchanged base lighting, not demand
acceptance. Demand MUST earn NEW twelve-state HDR and final display acceptance.

Same original12states/ABBAAB/8warm+32measured, original pooled AND paired GPU/fence
median/P95<=1.05, same-role drift<=10%, zero measured recurring allocations/image
uploads including cumulative gaps. Ground AND all4horizons active/comparable,
>=5%pooled GPU gain and each paired median lower. Actual three-pass ownership
must match selected transport; no comparison work during cost. After ALL timed
cohorts:12displaypairs<=1RGBLSB/exactalpha, then12freshHDRpairs under unchanged
1e-4+.01*max(abs(reference),.01). Exact sources/frame/assets/packet/readiness and
terminal owned process required. Verifier --demand exits1 for any rejection.

No threshold waiver, unchanged retry, default/browser/native registration or
deployment after failure. Ordinary4173 and open tabs untouched. Per-pixel reuse
rate, motion, streaming, ordinary FPS and native/Metal remain separate gates.
