# Headlamp source capability specialization

OFF/unregistered `shaders/webgpu/headlamp-shadow-specialization.mjs` selects
the existing hard, four-sample or analytic headlamp function branch. The common
prefix (enable/near-light/origin/radius) and selected arithmetic remain intact;
other function bodies are unchanged. Guard/inter-branch drift and unresolved
method dependencies reject. Classification uses Math.fround to match GPUF32
thresholds (<0.5, <2.5, otherwiseanalytic); nonfinite values reject.

Four tests pass, including all3methods through Naga on actual Direct and Specular
local stage closures. This is not GPU image equivalence or compiler performance.
No frontend, settings or resource ABI was changed. Production must never bind a
variant incompatible with the current method: use atomic prepared bank
publication before any future integration, not silent fallback to another method.

`tools/headlamp-specialization-compile.mjs` performs one canonical-then-analytic
Direct local D3D12 pipeline readiness observation with automatic layouts and
retains complete WGSL sources/times as preparation progresses. The owned360s
run ended incomplete as recorded below.
It does not draw, guarantee cold driver caches, balance
compile order or reproduce ordinary frontend initialization. Results pending.
This differs from previous query-loop rewrites: unreachable method branches
are removed rather than merging query callsites. Terrain/sky/line-light
capabilities outside the headlamp function remain untouched.

## Incomplete Compile Probe: No Comparison

Owned child27200 was terminated by the360s parent deadline (360.399293s);
canonical Direct local87139-byte WGSL never produced a ready result. Analytic
compilation was never reached. This is NOT a measured canonical-vs-specialized
speedup, a shader correctness failure or the same explicit-layout production
startup measurement. Do not rerun unchanged or increase the timeout to obtain
a convenient comparison. `evidence/headlamp-specialization-compile-20261113/incomplete.zip`
retains owner receipt, started marker, exact canonical source and executed
tool/transform snapshots. Replay test explicitly rejects a successful-result
interpretation. No shader/default was registered or deployed.

After this terminal run, unresolved method-reference matching was hardened to
accept WGSL whitespace/comments between member accesses; an adversarial test
covers it. This postrun source guard did not execute in the retained probe.
Independent review found no current branch extraction/classification error.
Next compiler measurement must borrow the actual RHI explicit-layout contract
and complete source options, not silently treat auto-layout as equivalent.

## Actual RHI Route Prepared

`tools/helpers/headlamp-source-device.mjs` intercepts only actual local modules
containing `shadeLocalInternal`, `headlampShadow` and exactly one Direct/Specular
entry. It preserves descriptor metadata, uses the RHI's existing layout/cache
path and saves both original and selected/pruned WGSL. No auto-layout is added.
Driver `AIR_HEADLAMP_SOURCE_VARIANT_RHI=1` requires isolated observed normal-clock
mode, refuses the ablation route and asserts recorded shadowMethod3 before GPU
preparation. Five adapter/source/Naga tests pass.

## Actual RHI Completed: Startup Still Unresolved

Child10392 exited0 after326.561803s with no GPU errors. Direct local prepared
in94.400s, Specular local96.444s, Specular solar38.798s. Earlier ordinary-source
observations were95.851/103.132s, but these are NOT balanced cold-cache cohorts;
do not claim a compiler speedup. The multi-minute startup problem remains.

Both actual local modules were transformed: Direct84169->81720 JS characters,
Specular82073->79624 characters (UTF8 files are four bytes larger). Full derived
sources are retained in `evidence/headlamp-explicit-rhi-20261113/gpu.zip`.
The field and all14HDR files are byte-identical to the previous observed-view
archive; the new archive references verified SHA256s instead of duplicating them.
Replay test derives selected WGSL again and verifies every raw reference.

Both history cohorts used specialized local modules. Their canonical/candidate
labels compare history OFF/ON, not headlamp specialization. Cross-archive HDR
agreement covers the inactive-headlamp scene only; active headlamp, method
switches, explicit rendered fixtures on other platforms and atomic source-bank
publication remain unverified. No default/production promotion. Do not repeat
this unchanged test expecting startup to become fast.
