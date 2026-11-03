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
Final broad test handle74056 currently running; explicit skip only prepared NASA
pack probe absent from fresh worktree. No claimed final suite outcome yet.

Next: use existing gpuStagePerf=specular on final source, retaining ordinary
scene/physics. No new GPU profiler or shader optimization is implemented here.
The performance problem/full goal remain open; no public deployment.
