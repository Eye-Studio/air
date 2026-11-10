# Ordinary DOF Zero-Coverage Samples

## Repair And Scope

`ray-finish-entry.js::proGatherSample` used to read scene radiance before
calculating coverage and always evaluated `sampleFx * weight`. A rejected
infinite sample therefore produced NaN through infinity times zero, poisoning
the normalized gather. `finishOptics` then replaced that NaN with black. The
final presentation bounds cannot recover radiance already replaced upstream.

The shared helper now calculates coverage first and returns exact zero when
weight is zero, without reading radiance. Positive-weight arithmetic and the
three ordinary DOF methods are unchanged. This also removes rejected radiance
fetches, but no whole-frame performance improvement is claimed.

The user says there is no visible blur and does not know the DOF setting. Off
is the default; do NOT classify the remaining Sun contour as a DOF bug from
this repair. The user was given the Effects/Motion setting location. Their
updated local4173 screenshot still shows the Sun rim after the presentation
release. That defect remains OPEN. This change is in the research tree only,
not the served f8e99a042 runtime or production.

## Actual GPU Evidence

`tools/ordinary-dof-coverage-gpu.mjs` executes actual ordinary gather, all three
`proScreenDofColor` branches, `finishOptics` and current display helpers. Depth,
CoC, scene-radiance and zero-flare getters are controlled, NOT an actual scene
or full optical camera simulation. Twelve cases cover methods1/2/3, admitted/
rejected depth and finite/infinite radiance. Before-gather bytes match the
original released function hash
`76c15c35966f25abe15d3b9d4f541a597d96a9ab38c7d863370ded431ef7af1f`.

Owned D3D12 child17176 exited0 in0.664s without GPU validation/device errors.
All three rejected-infinite cases change from NaN/black to the finite center
color2. Six finite cases preserve RGB byte-for-byte. Accepted infinite rays
remain infinite, not falsely sanitized by this coverage fix. Rejected sample
read counts fall from4/2/17 to1, with admitted counts unchanged. These are
instrumented getter counts, not texture bandwidth or FPS measurements.

Archive `evidence/ordinary-dof-coverage-20261110/gpu.zip`:
SHA256 `0d84857b84220eef0e306a35040ec7b74261d29367a4ddacdd76c0fc05444fca`.
`tests/ordinary-dof-coverage-evidence.test.mjs` authenticates inputs/sources/raw
outputs and rejects rehashed false results. Five independent worker tests
check the generated fetch order and scalar coverage arithmetic. Nineteen
focused tests passed, including prior stellar and native optical receipts;
this is NOT a new full-suite, native-window, Metal or user-frame acceptance.

## Near-Sun Diagnostic

The existing bounded stellar probe now accepts optional `sun-detail` (default
mode source and historical stellar evidence remain unchanged). It samples a
tight Sun field with glare at camera heights0.23m/2m/200km, overhead/low Sun,
plus vacuum, through actual scalar/resolved shared sky helpers. Empty-scene
visibility and spherical-coordinate getters remain controlled.

Owned child6708 exited0/1.281s with finite nonnegative HDR in all20 outputs and
matching scalar/resolved display pixels. The low-Sun image was inspected: no
dark disk rim; the frame-edge body horizon is expected. This excludes neither
actual scene geometry/clouds/effects nor a Metal-only issue. Diagnostic data
remain in `.air-agents/sun-source-detail-20261110`; these are not an independently
packaged golden scene receipt or a proof the user's frame is correct.

```text
node tools/stellar-sky-bounded.mjs <Dawn index.js> <new output directory> sun-detail
node --test tests/ordinary-dof-zero-coverage.test.mjs tests/ordinary-dof-coverage-evidence.test.mjs
```

Next isolate the actual client's active pass/settings and loaded sources,
preferably with an explicit small diagnostic snapshot rather than repeatedly
asking the user for every setting or rerunning these completed controls.
