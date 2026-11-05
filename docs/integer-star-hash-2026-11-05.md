# Shared Integer Star Hash

## Implementation

Previous continuation was PROGRESS: ee8e554a5 localized the largest selected
native-backend discrepancy to the reflected stars contribution. This change
replaces only starHash in shared `shaders/webgpu/ray-stars.js`. Existing star
cells, four seeds, angular coordinates, tint, brightness and visibility policy
are unchanged; the procedural star positions change intentionally.

Normalize signed zero, bitcast float32 input lanes to u32, mix with unsigned
multiply/xor/shifts, then convert the upper24 bits to an exactly representable
fraction in [0,1). No sin/dot/fract amplification remains inside the hash. This
is common WGSL consumed by browser and native assembly, not a backend fork.
It does not make all floating-point ray/atmosphere arithmetic bit-identical.

Archimedes owned only `tests/star-hash.test.mjs`: seven CPU/source tests cover
fixed independently frozen BigInt-derived words, float32 bitcasts, signed zeros,
negative cells, all four seeds, range/lattice and a bounded distribution smoke.
These are not direct GPU hash-vector or visual-quality tests.

## Captured Full-Sum GPU Test

`tools/build-specular-star-hash-plan.mjs PLAN CAPTURE NEW_PLAN` extracts the exact
new function from the shared factory and original Solar code from bounded capture
metadata. `probe-sky-candidate PLAN NEW_DIRECTORY` independently admits the
original source and one pure Naga-validated replacement function. It replaces
only starHash, keeping the original full sky return and all other captured WGSL.
No component-return selection or disabling stars/atmosphere is used in this test.

Six sequential Vulkan/DXC runs: full-before/candidate/full-after, two restored
repetitions each. The prior browser exactness predicate remains unchanged and
all commands exit1 as expected. The old browser image is NOT a golden image for
a deliberately changed procedural star pattern. Neither native backend is
promoted to a browser oracle and no tolerance was added.

At reflected MISS448,157, original largest Solar RGB difference was about0.88.
New Vulkan RGB [0.4095009863,0.4324381948,0.4763337374], DX12
[0.4095009565,0.4324382544,0.4763337672]: maximum5.9604644775e-8.
Original per-backend whole output and semantic records recover before/after;
all earlier words, including padding, and later non-color semantic words stay
unchanged within each backend. Four other points still diverge in Prepare.
This corroborates the hash's causal role in the large selected stars mismatch,
not universal image exactness or an Earth FPS improvement.

Shader identity independently reconstructed by Node and matched to GPU reports:
original Solar c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f;
candidate Solar 9382a700fd9b6d4909245709044459e37496bf21d2380ff2b7fffbe548327a38;
replacement function f9df61fc056787b7b4a60f8778eb491f996033a4e396efebaa96829b0ff4190d.
The native selector rejects intervening declarations before rotateY. A reviewed
latest-binary Vulkan candidate recheck accepted the source-bound plan and exactly
recovered the earlier candidate outputs/records; it was not a cost retiming.
Initial boundary-unit failure exposed Naga24 spans stopping before the final
brace; now explicitly accounted for without allowing extra declarations.

`tools/analyze-specular-star-hash.mjs` enforces exact run/repeat/plan inventory,
stable repeats, original output+semantic recovery, earlier/non-color invariants
and independently reconstructed injected-source hashes. JSON key order is not
hash identity; actual-data analysis exposed and fixed that comparison defect.
Raw compact12reports+original Solar source/plan are393391bytes:
`docs/evidence/star-hash-20261105-records.json`. Large mismatch detail lists are
omitted with their original report SHA-256 retained, not claimed reconstructible.
Derived evidence: `docs/evidence/star-hash-20261105-analysis.json`.

```text
node tools/analyze-specular-star-hash.mjs docs/evidence/star-hash-20261105-records.json NEW_OUTPUT
```

Read-only integration review found plan/source binding, exact function boundary
and padding-claim gaps; all fixed, final no findings. Historical tests initially
failed9 old shader SHA pins. No pins were changed: exact fail-closed
`tests/helpers/star-hash-history.mjs` projects only the reviewed function into
those old receipts; source/mutation tests independently lock the new function.
Historical focused19 tests pass. Prior cost receipts are NOT fresh cost evidence.

## Build And Live Limits

Assembly passes; native build validates generated WGSL through Naga; native
gl-native check passes with56 existing warnings. Rust41 tests pass. Normal web
build including prebuild passes174.6s, bundle app.17008e73f3.js SHA-256
17008e73f3edb8364d21f75bf9a4dc84cf0049aac74d8c851f061937890bedb0.
Live smoke uses existing Chrome tab1570325110 and existing HTTPS4173, staging only
the uniquely named bundle and QA HTML, not overwriting the ordinary entrypoint.
Original native window242943882 and Microsoft sign-in are untouched.

Actual orbit startup still showed core-passes loading beyond82s. Later interim
frame displayed astronaut against gray while primary Glass compiled. Console
reported atmosphere33.293s/directLighting31.028s/SolarVisibility18.717s and still
glassPrepare compiling. No errors observed then, but incomplete image is NOT
visual acceptance. Do not quote interim88FPS/3msGPU as full-scene performance.
Later live observation: glassPrepare109.151s, glassExpand22.545s,
glassLighting70.179s; glassSolarLighting then still compiling. Tab remains alive,
not an observed crash. This is an actual long-start defect, not a success hidden
behind interim FPS. Reuse that same live tab next; do not restart the compilation.
Final full Node suite3459 total,3404 passed,55 skipped,zero failures,77871.3797ms.
The nine initial historical failures are resolved by the exact projection above.

No public deployment or fast-start/FPS success is claimed. Full goal stays
active; primary enabled-feature Earth GPU/startup and all other gates remain open.
