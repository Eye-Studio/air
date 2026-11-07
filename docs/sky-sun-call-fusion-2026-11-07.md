# Camera/Volume Sun Source Fusion

## Predeclared Gates

Current dry/clear/fused single-point Solar7955 is the sole source baseline.
Before candidate measurement, require nonfallback error-free same-package
Dawn0.6.2 D3D12 pipeline creation <=0.80 of the initial control. If it fails,
stop without another spelling or native/image matrix. If it passes, require
the same gain against an after-control and <=5% control drift. Observed compiler
times are not universal cold startup guarantees.

Then require unchanged finite native images with the same input/capability/ABI,
and same-source control/candidate/control20draws/16reheats/discard4. The complete
component median must be <=1.02 of BOTH controls, with <=5% control drift.
This is primarily a compile-cost hypothesis: runtime nonregression is mandatory;
any claimed FPS improvement requires an independent real scene measurement.
The old native/browser mismatch remains a failure, not waived parity.

No production activation follows solely from these retained-input gates. The
remaining numeric/scene/platform/ordinary acceptance and exact opt-out remain
required. Full original goal scope is unchanged.

## Source Candidate

`tools/sky-sun-call-fusion.mjs` retains the actual camera and volume optical-
depth calculations, but calls their common function at one source location.
It adds no pass, binding, sample reduction, lookup table, cache or old-frame
input. Separate surface-Sun optical depth remains unchanged. The source-only
audit and important guards are `docs/sky-sun-call-fusion-audit-2026-11-07.md`.

The helper retains camera admission z>0.5, volume !(z<0.5), camera double bias,
volume single bias, empty-path camera query and volume indices0..11. Original
position/density/scattering/transmittance expressions and ordered reduction
are copied from source-guarded canonical code. Camera extinction still uses
betaM*0.35 in the original compositor, independent of volume extinction.

Selected source has two optical-depth call sites (shared Sky and unchanged
surface Sun), down from three; declarations are not counted as calls. Compiler
unrolling/specialization can still defeat the intended code-size benefit.
All quality/performance/ordinary acceptance flags remain false. The first
compiler gate failed; the terminal result below closes this implementation.

## Reproduce Safely

The common `tools/current-solar-compile.mjs` owns compiler execution for both
the old rejected point predicate and this candidate, retaining existing Dawn
device/runtime cleanup and provenance. Thin variant CLIs do not relax ordinary
capture validation or copy the433MB payload for a compile-only measurement.

Child arguments are currentbedb capture, official local webgpu0.6.2 index.js and
original/candidate. Always launch through the existing hidden AirOwnedProfilerJob
6GiB/120s/4GiB-free/256MiB guard; no clocks/security/counter-policy changes.
The runtime currently published on the site is unchanged by this source trial.

## Terminal Result: Rejected

Actual current-source Dawn0.6.2 D3D12 pipeline observations were
25217.2625ms before and30593.3717ms candidate (ratio1.21319162617), failing the fixed
<=0.80 gate. Both compiled without diagnostics on the nonfallback adapter.
Owned children29288/16224 exited0 with empty cleanup errors; guard wall times
25.791/40.569s are NOT pipeline times. No after-control, image/native/runtime
cost matrix or ordinary activation followed. No compiler-cause claim follows
from the source having fewer static calls; do not sweep spelling or loop forms.

`docs/evidence/sky-sun-call-fusion-20261107/` retains seven length/SHA-manifested
artifacts. `tests/sky-sun-call-fusion-evidence.test.mjs` regenerates exact
current/candidate source and checks the fixed failed gate using the common
`tests/helpers/dawn-compile-evidence.mjs` reader. These are compile-only API
wall observations, not GPU execution times, images, live startup or FPS.

The SAME before log/guard/stderr bytes from child29288 were subsequently reused
as the explicitly declared control for `docs/global-field-reuse-exit-2026-11-07.md`.
They keep their Sky policy/mode and are not a fresh or relabeled control run.
