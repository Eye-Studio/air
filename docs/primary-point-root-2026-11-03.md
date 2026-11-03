# Actual Planet Seed Depth Attribution

Successor to `primary-source-capture-2026-11-03.md`. New material input is the
actual23/0 submitted source, not the old authored Everest field. The previous
turn is PROGRESS: it supplied actual bound bytes and a reproducible codec.

## Continuous Reference And Actual GPU Replay

`tools/qualify-primary-point-depths.mjs` checks target, source capability and
selected ray/camera/body/altitude/AA coefficients against the captured source.
It reconstructs the unjittered mono continuous camera from stored coefficients
and uses `createPointRootQualifier` on the actual v3 descriptor/samples. All256
historical4km grid rays qualify as strictly decreasing pure-point continuous
prefixes. Maximum absolute error relative to this continuous model: seed
0.769871m, canonical0.054704m. This is attribution evidence, not a new admission
tolerance or a bit-exact f32 ray simulation. Unsupportedv4/blends reject.

`tools/primary-point-root-gpu.mjs` then executes the production `proCameraRay`
formula on GPU, not just CPU-generated ideal directions. Exact124f32 uniform
bytes and logical source packet feed the existing canonical shell/global-field/
root functions. It records actual GPU directions, full canonical root, field
at seed, bracket signs and refined root. The continuous reference is recomputed
using those actual GPU directions, with its interval/pure-core checks retained.
Actual input, source and code hashes are recorded; verifier regenerates and
compares descriptor/inputs rather than trusting a success string.

Existing headless Vulkan executor SHA:
`4944ce59dc24777524b02197dab56d5d006c02df24571e562095b0770cba0e83`.
RTX3060Ti/NVIDIA617.42, no browser/window/native game/server was started.
Actual positive dispatch completed256records/errors0. Maximum absolute errors:

| Method | Error Relative To Stored Continuous Point Model |
| --- | --- |
| Captured mesh seed, actual GPU camera direction | 0.769992999m |
| Replayed canonical root | 0.054838771m |
| Diagnostic24bisection refinement | 0.000818700m |
| Bounded4step secant refinement | 0.001512507m |

The canonical replay differs from historical canonical GBuffer distances by
at most0.042724609m. Historical source payload and exact submitted shader text
were not captured alongside those old grids. Do NOT claim bit-exact replay or
retroactively certify their full source identity. Still, the actual-source
field/model/GPU results consistently identify seed approximation as the large
depth error in this sample, rather than a comparable canonical solver error.
Metric ray-depth error remains distinct from projected positional LOD error.

## Small Shared Refinement Candidate

`shaders/webgpu/bracketed-relief-refinement.mjs` emits a single shared WGSL
function. It requires an independently established first-crossing bracket;
rejects invalid/too-wide ranges or missing outside-to-inside signs; uses at
most two endpoint + four secant field evaluations; returns UNKNOWN(-1) unless
residual satisfies its fixed local numerical criterion. It does NOT search or
certify the preceding ray interval. The observed1.5mm distance is a diagnostic
result, not an all-source error bound. The helper is currently imported ONLY
by the diagnostic fixture, NOT ordinary primary pipelines or native assembly.

The diagnostic bracket extends4m beyond the old pair. That fixed bracket is
NOT a source-certified mesh-error envelope for other locations/grazing rays.
Before ordinary integration, derive/validate bracket and first-crossing
ownership for the admitted cover, preserve unknown/masked/local competition,
and measure total GPU/startup cost. Do not plug this helper into every primary
ray merely because its local residual is small. Do not run24bisections/pixel.

## Evidence And Negative Controls

Evidence: `docs/evidence/primary-point-root-2026-11-03/{positive,secant,omitted}`.
Exact fixture code, small query/uniform inputs, receipts, raw GPU reports and
analysis are tracked. Relief input bytes are regenerated from the prior pinned
source archive, not duplicated three times in Git. Run generation into a NEW
directory to reproduce, then the existing executor, then verify. E.g.:

```text
node tools/primary-point-root-gpu.mjs generate <new-dir> --secant
gpu-buffer-fixture.exe <new-dir>/fixture.json <new-dir>/report.json
node tools/primary-point-root-gpu.mjs verify <new-dir> <new-dir>/report.json --secant
```

Actual omitted-field control completed256markers/nativePASS but verifier
rejected all256 rays: absent field evaluation cannot pass on markers alone.
Analyzer `ok` means diagnostic records/prefix/brackets are complete; measured
errors are reported, NOT silently converted to a full-scene quality threshold.
Pipeline creation times in raw reports are NOT GPU time, startup or FPS gates.

Independent Codex Euclid added8CPU/reference guard tests, completed/closed.
Coordinator13focusedPASS including actual reports, omitted control and both
complete wrapper Naga checks. Recorded numeric ranges are regression checks of
these observations, not new global admission bounds. Full follow-up in handoff.
Full3828tests/3796PASS32skip0fail43.470s with explicit Naga validator, exit0.
Final malformed-view/invalid-witness guards followed by focused13PASS.
No browser reconnection attempt, source acquisition, default/public deployment
or engine runtime change. Full objective remains active/incomplete.

NEXT: source/view-certified small bracket and nearest-prefix ownership, then
integrate the shared bounded helper in private primary seed and run changed-
method whole-frame/quality/moving-view gates. Prior unchanged primary cost gate
remains closed/positive; do not retime that old method again.
