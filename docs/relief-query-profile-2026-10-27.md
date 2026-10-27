# Relief Query Profile And Atmosphere Closure

## Measurement Protocol

Run `node tools/stage-relief-qa.mjs` against the existing trusted HTTPS dist,
then open `tests/global-relief-oblique-gpu.html?wide=1&frame=1&bench=1` in the
existing browser tab after normal scene teardown. No new server is needed.
The overlay is QA-only; replace it with a clean production build afterwards.

The ordinary independent f64/GPU4225ray root/normal gate executes FIRST.
`tests/relief-gpu-benchmark.mjs` then uses the same actual two-interest ETOPO
packet/rays, three64-wide kernels,67workgroups (last has1active lane):

- `benchDistance`: scalar root API, stored as vec4(t,0,0,0).
- `benchProjectedHit`: normal-bearing API but only .x stored, same sink shape.
- `benchNormal`: live full normal-bearing vec4 store.

Each has3warmups/9measured rounds, rotating positions to balance order. Each
sample is ONE dispatch in its own timestamped pass. Output clears are outside
timestamps and every final output is read back, compared with validated roots;
the normal sink is checked finite/unit/against the reference. Bindings, shader
SHA, raw ns samples, median/min/max/MAD/p95 and observed pipeline-creation wall
time are reported. Unsupported/coarse/invalid timestamps fail closed. p95 of
nine by nearest rank is the maximum, not a confidence bound. Pipeline cache
state is UNKNOWN; do not call these cold compiles. No RAF/wall-time FPS proxy.

## Observed Results And Interpretation

Chrome WebGPU/NVIDIA Ampere, host RTX3060Ti/driver617.42. Before/after snapshots
showedP8/210MHz/405MHz and17percentGPU; not continuous in-pass telemetry. The
user's old native window remained open, so other GPU contexts/scheduling and
clocks were NOT isolated. Raw reports initial.txt/hardened.txt in
`docs/evidence/relief-benchmark-2026-10-27/` retain all samples and scope.

Hardened run: scalar median2.031616ms, projected median2.031616ms, full-normal
median2.621440ms for4225queries. MAD0.262144/0.589824/0.786432ms and wide spans
make small deltas unreliable. Roots and retained normals match exactly.
Shader SHAb0409bc147eac67863fc2fcc492debe7d5100f94dd4f5e85af6ede9dd4ff2ece.

The scalar API change has NO demonstrated speedup over the prior projected
consumer; driver dead-code elimination is a plausible explanation, not an IR
inspection result. Full-normal is a different output contract, not an old-engine
baseline. Do not turn these numbers into frame FPS or scale linearly to full
resolution. First observed create wall times341/621/1113ms and repeated3/2.6/
5.7ms illustrate cache-state confounding; neither establishes cold compilation.

## Actual Production Source Reduction

The profile prompted checking source closure rather than claiming a speculative
API speedup. `ray-pass-manifest.js:buildRayPassWGSL` previously submitted ALL
assembled atmosphere functions. Now ONLY its atmosphere pass uses the existing
fail-closed `selectStageModuleSource`, already used for transport stages.

| World Field | Before UTF-8 Bytes/Fns | Selected UTF-8 Bytes/Fns |
| --- | --- | --- |
| Sphere/local terrain | 85920 / 200 | 42688 / 77 |
| Global fine relief | 99556 / 221 | 53535 / 95 |

JS string lengths are85918/42686 and99554/53533 respectively; the two-byte
difference is a retained non-ASCII comment, not a source/body change.

Retained bodies and every resource declaration remain byte-identical. No new
pass, approximation, binding or disabled effect. `pruneStageFunctions=false`
retains the original source for diagnostics. Transport builder inputs are NOT
prematurely trimmed because their generators require uncalled wrapper bodies.
Global atmosphere no longer even submits its unused global normal function.
This is a source-size reduction, NOT a proven compile-time or frame-time gain.

## Checks And Open Gates

- 1703NodePASS/15skip/1718total36.17s. Additional global-field closure variant
passes the targeted test; retained bodies, globals and idempotence checked.
- Shared default assembly and offline native Naga check PASS10.28s.
- Actual native WorldDry13x9 atmosphere surface/limb/off/replay Vulkan PASS3.08s,
DX12 PASS58.63s; same reported surface/limb control values as the prior source.
Test duration is not GPU frame time; warm cache state is uncontrolled.
- Cursor read-only protocol review66bd3224 completed76.763s/exit0/no changes,
correct snapshot035ed901. DCE/store/workgroup/poison controls considered.
Its rough p95 comment was not adopted: test explicitly uses nearest-rank n9max.
- No new terminal windows/servers or app restart. Full goal remains active.

Clean2878cf59 build PASS127.0s, app.c5c7d719db.js, builtAt03:35:52.299Z;
trusted local HTTPS exact revision/UI/bundles PASS, dirty=false. Earlier local
build was deliberately interrupted because an unstaged knowledge-index edit
made its provenance dirty; its process tree was verified stopped before this
single replacement build. No source failure or duplicate builder remained.

Updated ordinary Alps-actor/Andes-camera200km Earth image retains the surface,
NASA4of4/Jolt2391.4m/no waits and camera21/24. Atmosphere ready, reflections
ready at final capture, current errors[]; ordinary.png/ordinary.txt/errors.json
saved alongside the timing reports. No visible new black patches; image remains
soft and is not final quality accepted. This is not a fixed-clock pixel A/B.

Controlled foreground/full-frame performance remains a subsequent gate, not
implied by this microbenchmark. Native fine-field upload, source detail/LOD, poles, interior
lighting, water/rocket/XR and all original acceptance remain open. Main remains
75e6bb67 until a scoped accepted production release is promoted.

The generic module selector still resides in the existing glass transport
builder, already shared by other transports. This does NOT compile GPU glass
effects for a glass-free scene, but extracting the shared parser from that
feature-named owner remains architecture debt. Do not repeat only API-level
refactors and call them measured rendering speedups.
