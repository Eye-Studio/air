# Regional Relief Compile Qualification

## Result And Mechanism

`tools/research/regional-relief-source.mjs` adds an explicit parent-v1 regional
source specialization. Unlike overview-only, it retains the real primary
602x602 ETOPO layer, `globalReliefPrimaryHeight`, blend weights, fine-dependent
normal footprint and canonical version1 solver policy. Only absent point and
secondary-camera paths are removed. It reuses the pinned canonical overview
source validation/point-branch pruning, then restores the primary parent field
and its header/normal rules; there is no copied height or marcher algorithm.
`specializeRegionalDirect` reselects each existing Direct entry closure. Same
five-stage/16B compact ABI, no extra dispatch or binding.

This remains a research generator, NOT a current renderer option or default.
Browser/native runtime sources and production policy were not activated.

Real D3D12 RTX3060Ti child26640/session55895 completed exit0 in123.541s.
Both ordinary five-stage owners executed over the same actual primary Gbuffer.
All32 complete HDR frames match across hard/sampled/analytic/headlamp-off;
errors0. Other user Chrome workloads remain active and untouched.

| Shader | Full Source Compile s | Regional Compile s |
| --- | ---: | ---: |
| DirectPrepare | 46.845 | 3.547 |
| DirectLighting | 27.689 | 3.640 |
| DirectSolarVisibility | 17.751 | 2.453 |
| DirectSolarLighting | 7.105 | 1.043 |

Raw `probe/compiles.json` in the archive is authoritative for exact numbers;
these are same-process observed pipeline compilations, not universal cold-cache
or persistent-browser-cache claims. Compose remains identical/shared. The
primary trace stayed full source in this test, not a regional primary image.

Direct-only median milliseconds full -> regional:
hard11.436->8.880, sampled14.254->14.418, analytic4.260->3.932,
headlamp-off2.753->2.097. All4 meet <=full*1.10+.15ms; sampled is NOT a speedup.
No full-game FPS, character, material-atlas, reflection, post or native-window
acceptance follows from this bounded frame.

## Mandatory Data Witness

Version1 alone does not identify overview-only data. Actual immutable packet:
2160x1080 coarse grid, fineOffset2332816, fineWidth602, total2695220 floats.
`assertRegionalReliefPacket` admits the exact full payload and bounds before GPU
creation. Point/camera/parent2, padding and poison reject rather than disappear.

`tools/regional-fine-gpu.mjs` owned child19468 completed exit0 in1.219s. The
actual same packet is sampled by canonical, regional and rejected-overview GPU
sources at169 interior/blend/edge/outside positions. Canonical/regional F32
buffers match exactly; all169 regional headers report enabled.49 positions have
real fine-vs-coarse height differences, and49 reject the overview-only result.
Actual regional fine sampler compiled133.687ms versus canonical267.583ms;
this is a small height query, NOT a scene shader startup measurement.

`tools/pack-default-local-segment-evidence.mjs` requires both terminal receipts,
all source/raw hashes, compatible data, every complete frame/timestamp and the
independent fine witnesses. Content-addressed archive:
`docs/evidence/default-regional-20261110/qualification.zip`,10510490B,
SHA256 `74ddb8c7a0da39ad1db0d732ec784c3437a557fbd3fd26310eb7c08e86c5bc4f`.

## Rejected Predecessors

Explicit parameter instead of private segment state did NOT cure compilation:
same-session full local27.825s -> parameter48.272s.32frames exact and4GPU cost
budgets pass, but no promotion. It remains `tools/research/default-local-parameter.mjs`.
Nash's independent tests found a missing five-stage admission guard; fixed before
final focused tests, without emitted WGSL changes. Agent CLOSED. Cursor executor
still circuit-broken; no paid retry. Its archive:
`docs/evidence/default-local-parameter-20261110/qualification.zip`,10431265B,
SHA256 `38792e5053cc150c57f704fda0d7829e9fca30032280fbb8bedca05fdf48422e`.

The faster overview-only experiment is INVALID despite32 exact scene frames.
Its specialized HeaderOk rejects fineOffset!=0, silently disabling global relief;
the resident/masked local mesh hid this in the frame. It is retained as a
negative control under `docs/evidence/default-overview-20261110/`, explicit
`admission.json` accepted=false. Do not cite its compile/frame numbers as a
valid optimization. Harness and packer now enforce schema admission before
acceptance. The proposed one-line production overview policy was reverted
before commit; no release/build used it. The ordinary adaptive default is intact.

First overview owner9553 disappeared with tool-session restart; OS process
inventory confirmed neither owner nor child, no terminal report. It is an
interruption, not a compiler failure or timeout. Fresh owned recovery b ran once;
all original partial files remain. Do not restart solely on observation timeout.

## Next Required Integration

Add a shared **regional-v1** capability, not overview coercion: canonical shader
registration, strict world packet admission, browser/native assembly and RHI
atomic source+packet banks. Qualify all affected primary/specular/glass/glossy/
atmosphere stages. Preserve true v3/v4 details and cloud/reflection/DOF demand;
no new packet may publish until its complete compatible bank is ready. Both-eye
atomic upgrade/cancellation/rollback test was added to `relief-cohort-rhi`.
Then controlled ordinary runtime image/startup/cost and selected release gates
are still required. Do not promote this Direct-only test as whole-engine proof.

Current production/local runtime remains5d7cdb86d. Local4173 listener disappeared
at the same external restart; one hidden helper19792 restored existing dist and
strict trusted HTTPS/revision/assets verification passed. No tabs reloaded.
All new GPU owners are terminal. Full goal remains ACTIVE/incomplete.

Final checks:6585tests/6547PASS/38skipped/0fail in288.453s, session1939 terminal
exit0. Then serial offline gl-native Cargo check PASS (existing warnings).
Logs `.air-agents/regional-relief-full-tests-20261110.log` and
`.air-agents/regional-relief-native-check-20261110.log`. No build of research
root dist, browser interaction, production policy activation or deploy occurred.

The Windows socket table later reported no listener/FinWait1 while helper19792
and child18448 remained live. A second strict HTTPS content/revision verification
passed in under one second. No duplicate service was started; a socket inventory
alone is not authoritative evidence that this endpoint needs restarting.
