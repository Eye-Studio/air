# Ordinary Earth GPU Attribution

Source-only diagnostic branch from main3c6e58ef6. No renderer/shader changes,
point seed, root guard or rough sampling candidate. Existing bounded GPU loop is
now explicitly admitted for loopback-only Earth/mono/manual ordinaryBurst=1,
framePerf=1/gpuBurst=1/gpuBurstStart=manual, with no qa/pointPrimary parameter.
Natural physics, animation, shader time and ordinary adaptive admission remain
live. This is cost attribution, NOT fixed-view equivalence or foreground FPS.

tools/build.mjs exports existing production code-bundling functions without
running main on import. Its CLI still runs the normal full build. Kuhn Codex
worker implemented the staging helper/tests using those functions, not a second
bundler. Actual code-only staging4.432s, app327c4aec3a on clean2c0b0ada; borrowed
characterad414e9e11/stylesbe87a848e6 hashes verified. All global assets/runtime
are served by existing HTTPS4173; no full build/data cook/new server/native.
Same Chrome3/tab1570324723 normal menu ->Earth, no precision preset.

First ordinary run240submitted frames/final120GPU samples on RTX3060Ti/617.42:

| GPU Median | ms |
| --- | ---: |
| Whole encoder | 33.914880 |
| Specular transport | 18.317312 |
| Primary trace | 5.111808 |
| Direct transport | 4.325376 |
| Aerial producer | 2.752512 |
| Aerial resolve | 1.507328 |
| Final output | 1.048576 |

Wholep9539.4559488/Specularp9523.59296ms. Render788x559/canvas1577x1119,
followcamera, source single-point-v3/unrequested with no queued transition,
core/reflectionsready, clear cloud bank, automatic aerialACTIVE with50%coverage.
No input movement, but live camera/physics settle and idle animation mean poses
change; report records BOTH configurations. This is not an A/B speedup, source
fidelity certification or an ordinary foreground FPS result. Separate medians
are not an additive per-frame decomposition. Specular is the largest measured
family (~54% of whole-median magnitude), unlike the earlier fixedQA attribution.
Evidence is in docs/evidence/ordinary-earth-profile-2026-11-03. Screenshot is a
post-run live view, not exact timestamp-matched HDR/image validation.

Review follow-up7968a31e rejects queued/compiling/prepared source changes, missing
consumer status and retired controls after character/warmup awaits. Focused29
initial tests and later24(including realJolt/lifecycle) pass. Initial broad run
found two stale precision-only test contracts and a missing local node_modules
path; contracts updated and existing dependency junction installed, no download.
An additional source-pattern assertion expected setup immediately after await;
updated it to REQUIRE the new abort check. Final broad run:2916total/2888PASS/
28skip/0fail37.6558281s with Naga enabled. One explicit skip is the prepared NASA
pack probe absent from the fresh worktree; others are existing environment gates.
Assembly check passes. No shaders/rhi/engine/index source diff against3c6e58ef6.
No full npm production build/native gameplay gate is claimed; code-only staging
uses the actual production bundling path but does not prepare/copy global assets.

## Completed Stage Attribution

Final runtime app18f2c9f17b, source1bb8d893 (includes review guard7968a31e),
code-only staging4.564s. Same existing tab now opened ordinary URL with
gpuStagePerf=specular in addition to flags above. No precisionQA. Strict readiness
accepted active single-point-v3/unrequested (no queued source)/automatic aerial
ACTIVE/clear cloud bank/core and base reflection ready. Manual240frames/final120:

| GPU Median | ms |
| --- | ---: |
| Whole instrumented encoder | 31.162368 |
| Specular Prepare | 0.589824 |
| Specular Expand | 7.274496 |
| Specular local lighting | 0.327680 |
| Specular Solar | 6.291456 |
| Specular Compose | 0.458752 |
| Primary trace | 4.980736 |
| Direct | 4.456448 |
| Aerial producer / resolve | 2.818048 / 1.507328 |

Wholep9532.9678848ms, errors[]. Stage settings/status/report/image/provenance
tracked in the same evidence directory. Render788x559, same actual photo4of4/
terrain35-12. Live poses/lighting differ from the earlier run; additional pass
timestamps are enabled. The lower whole number is NOT an optimization result or
an A/B comparison. No shader/formula/feature was removed to obtain this profile.
The two heavy Specular stages are now the concrete target, not an assumption
that terrain primary hits alone explain the whole slowdown.

Historical next: inspect the existing unaccepted finite-stagnation exit candidate453ba0b20
(two canonical root lines plus strict source pins) against this corrected ordinary
view. Its synthetic36GPU roots already pass; DO NOT rerun that component gate or
reintroduce its private point seed. Real query frequency, actual production
fields and matched whole cost are still missing. Camera compression diagnosis
in its old receipt was corrected by the delivered camera patch; do not revive it.
If no real saving, close it rather than relaxing root/geometry correctness. Do
not retry closed cache-only sky/SSR/rough-ray methods. No new shader optimization
or public deployment is implemented by this attribution step. Full goal ACTIVE.

Successor `docs/relief-stagnation-real-2026-11-03.md`: real-field gate nowPASS
1512bit-exact roots/76182calls per variant butZERO savings. No guard-only cold
scene build or default promotion justified without actual production stall data.

After the completed burst, actual menu-button exit returned the same tab to the
normal scene menu, removed burst controls/report/framePerf UI, errors[]. Saved
ordinary-stage-menu.png. This verifies that completed-run teardown path, not
an exit while an NVIDIA compilation is still pending.
