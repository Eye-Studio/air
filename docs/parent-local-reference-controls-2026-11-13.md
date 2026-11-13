# Parent-local extended reference and hit controls

The original-reference-only ceiling is explicitly32768. Candidate/runtime
ceiling stays1024. Source tests strip QA instrumentation and verify the ONLY
reference arithmetic change is that ceiling; invalid ceiling options fail.
No production source, packet, captured request or tolerance was changed.

## Actual reference results

Owned RTX3060Ti/D3D12 process4040 exited0/14042.9288ms. All273 real Sun requests
finish intervalComplete in both original extended reference and candidate.
No exhausted rays, classification disagreements or GPU errors. Original calls
1324776, candidate188778. This is work count, not GPU time; all-miss comparison
alone remains insufficient for root acceptance.

Reference archive docs/evidence/parent-local-reference-20261113/capture.zip,
70341bytes/SHA256aa47a832ad32581a88fed55b15121b8ca9e7344f00114a78457286c731233e4e.

## Independent hit controls

tools/parent-local-hit-controls.mjs preserves all273 original48B input rows and
appends six separately labeled constructed rays: two fine-interior, two active
fine-blend, two slanted actor-support-entry. No CPU root certification is claimed.
tools/parent-local-controlled-roots.mjs adds actual GPU endpoint fields, point
weights, fine weights and weighted fine/coarse contrast.160B output rows retain
the complete128B root observations. The checker requires both endpoint signs,
completed hits in both solvers, intended domains, active blend contrast and
source-tolerance residuals. Corrupt/missing/sign/domain controls are tested.

Actual process6784 exited0/16727.6028ms. Both variants finish279/279:
273 interval misses +6 tolerance hits; zero exhaustion/classification/residual
failures. All6 bracket/domain controls pass. Two hit roots differ in bits;
max distance difference0.02734375m, while both satisfy their source residual
tolerance. This is observed classification/residual agreement, NOT a continuous
first-root theorem or exact-image equivalence. Do not hide the bit differences.

Control archive docs/evidence/parent-local-controls-20261113/capture.zip,
78831bytes/SHA256a11e44e3b99cf3b029d5ebd30710266a5d2d5bc138b89d53a6c10ea707072aee.
All process/report/actual/source/fixture receipts retained; parent inputs remain
independently pinned in the original complete query capture. Compilation
diagnostics/errors empty and5buffers destroyed in each owned run. Whole-process
latency is not shader compile time or FPS.12 relevant fixture/checker tests pass,
and actual assembled controlled module passes Naga.

Next: actual-runtime source compatibility, full same-frame HDR/display/geometry
comparison and paired uninstrumented cost. Candidate stays OFF; no default,
production release, native parity or FPS acceptance follows these query tests.

Independent CPU replay confirms the result. Current raw and runtime-provider
atmosphere modules with point-pair-v3-v4 both accept the pinned combined builder;
the marcher pin remains b3525c92 with original select/1024 ceiling. No source
specialization blocker was found (assembly only, not pipeline compilation).

Coverage gap remains: hit controls validate domains at returned roots, but only
actor-plateau admissions are currently counted. They do not prove parent-local
admission during the six hit paths. Add actual parent-admission counters before
claiming the fine-blend directional bound itself exercised; do not infer execution
coverage from role labels or successful hits. Full-frame/cost gates remain open.
