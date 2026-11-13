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
