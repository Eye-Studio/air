# Compact Specular Dispatch Depth

## Change And Predetermined Gates

The compact dry Specular ABI stores one leaf and both lighting kernels return
for gid.z>=1, but browser/native dispatch descriptors still selected four Z
workgroups. This change selects Z1 only for explicit primaryWater:false. Water
and unspecified capability keep Z4. Prepare/Expand/Compose, shader bytes, optics,
geometry, sampling, record layout and passes are unchanged.

Shared selection is getSpecularTransportStages in ray-pass-manifest.js.
Browser pipeline/resource owners and native profile assembly consume that same
selection. Native dispatch already uses the exported workgroupsZ metadata.
No scene-specific lighting equations or platform fork are introduced.

Acceptance declared before cost runs: eight same-view GPU fields must be raw
bit exact, finite and nonzero where applicable; original/original must pass,
omitted world must fail. Source attestations must remain unchanged. Since this
is exact dead-work removal rather than a claimed frame-speedup hypothesis, the
total-GPU nonregression guard is median<=+2%,p95<=+5% versus BOTH surrounding
original controls, each240 submitted frames/latest120 timestamp samples.
A sub-noise result is not an FPS win; no quality reduction or shader compile
gain is allowed. Full game/native/planet performance requirements remain open.

## Runtime Method

Loopback tests/specular-depth-scene.html uses the accepted existing game bundle,
original shader pipelines and two bounded transport scratch owners. Only one
owner encodes each arm: original Z4 or compact Z1; both allocations remain
resident in all cost runs. The comparison executes through one real view call
with NaN-poisoned producers and independent eight-field readbacks. Normal cost
frames do no comparison/readback work. No new tab/server/native window is used.

The current-view sky atmosphere candidate in view-sky-field.mjs is a SEPARATE
unregistered experiment; it is not part of this dispatch delta or runtime test.

## Results

Actual current-source original/original and original/Z1 comparisons: all eight
fields raw-bit exact, differences0/invalid0, nonzero HDR. Shader attestations
unchanged, including Expand20d09b88, Lighting787e21bb and Solaradaf602d.
Omitted world control produces14095744invalid words and is detected; original
render is restored. Console errors0; normal menu retirement passes.

| Arm | Whole GPU Median, ms | p95, ms |
| --- | ---: | ---: |
| Original Z4 before |38.862848|50.2038528|
| Compact Z1 |38.600704|49.9417088|
| Original Z4 after |39.649280|51.4457600|

Each240frames/latest120timestamps; every source-mode report has exactly240
matching frames,0fallback,0comparison, unchanged shader identities. The declared
2%median/5%p95 nonregression gate PASSES both controls. Observed median difference
is0.67..2.64%lower; do NOT sell this small unlocked-clock result as a major FPS
gain,100FPS, native gameplay or a compilation fix. Both scratch allocations
remain resident in every arm. Timing has no GPU diagnostic dispatch/readback.

Research full suite2927tests:2900PASS,27skip,0fail58.84s. Four additional QA
lifecycle behavior tests and three cost-analyzer tests PASS after that run.
Real offline native Cargo check PASS8.24s/52existingwarnings; exported profile
tests exercise dry1/wet4 on the same shared selector. Native images/headset
execution remain unverified. Independent Codex review confirms no dry live
write needs Z>0. Its QA review found/fixed fallback mode selection and late
readback publication; fixed paths have behavioral tests. Runtime fixed-view
captures preceded those final QA guard fixes, with actual0fallback/no teardown
during comparison. No numeric/dispatch math changed by those guard fixes.

Source checkpoint62af4201 was cherry-picked onto clean origin/main as9eaeb93f.
The clean release excludes all demand counters, QA proxy and view-sky-field
candidate. Its separate full suite2896tests:2864PASS/32skip/0fail46.81s before
explicit-validator rerun. Build initially lacked the ignored generated physics
WASM package; unchanged cached package was copied, not newly compiled. Prepared
geodata SHA checks pass; two declared input links materialize into artifact
bytes. Candidate build PASS126.1s, app4666140bcb/characterad414e9e11/stylesbe87a848e6,
revision9eaeb93f; dirty flag reflects untracked logs, tracked source is clean.

Release delivery/ordinary startup gates remain recorded separately. Research
evidence and helpers are retained on codex/view-sky-field-20261102. Do not rerun
the completed fixed-view controls/cost triad unchanged. The full goal and the
larger Earth geometry/Solar/NVIDIA startup problem remain OPEN.

Final clean-release validation with explicit existing Naga executable:
2896tests/2889PASS/7skip/0fail85.35s (bounded4 test workers), assembly PASS,
offline native check PASS19.49s/52existingwarnings. Tests and native generated
writers ran serially. Ordinary local HTTPS now serves the owned9ea artifact;
actual app4666140bcb script, terrain/Jolt/atmosphere/base reflections ready,
console errors0, image retained, normal menu return PASS. No QA route/proxy or
fixed daylight was active. Primary transmission remains deferred for missing
visible dielectric demand. Idle1FPS and night/house image are not final quality,
foreground FPS or native parity acceptance. Previous local artifact is preserved
at ROOT/dist-before-depth-9eaeb93f; existing HTTPS server was not restarted.

## Public Delivery

Runtime ba1c76106f219fd14237ea07c3d0ceae0baeb23a is PUBLIC. Deploy41471626722
completed SUCCESS, including build-push and deploy. Independent trusted HTTPS
verify-web-release passes exact revision, landing/game HTML references, bundle
contents and all four declared UI asset hashes. Public app8bfa308da0, character
ad414e9e11, stylesbe87a848e6; builtAt2026-11-02T15:29:23.309Z. Public obfuscation
output differs from local as expected; character/style hashes agree.

Same existing browser tab opened the PUBLIC ordinary Earth (no QA or source
proxy): actual app8bfa308da0 script, Jolt terrain active, atmosphere and base
reflections ready, errors0, screenshot retained. Normal return to public GROUND
menu passes. Primary transmission is still deferred for lack of visible demand.
This is public startup/delivery smoke, not all-effects/native/global quality or
foreground FPS acceptance. Raw public-verify/ready/errors/scripts/menu evidence
is adjacent. The larger performance and original full game goal remain OPEN.
