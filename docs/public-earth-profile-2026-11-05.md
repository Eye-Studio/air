# Published Earth Code: Ordinary Frame Attribution

NEXT CORRECTION: refit-only GPU default already FAILED its Earth cost gate;
see earth-character-refit-cost-2026-11-01.md. Do not follow the historical
GPU-BVH A/B suggestion below unchanged. GPU skeletal pose+raster stream reuse
is a materially different existing candidate; it needs moving-image parity
and ordinary Earth total-cost gates. No automatic/default promotion.

## Method

`tools/stage-public-earth-profile.mjs` replays pinned public runtime
f5fc94157fa56374d87fdf42c52638476e01f988 on the existing localhost HTTPS host.
App SHA8019e37a418d9f337ac49ee5703cbfa013940dc632e1587416ba2e2eec8f88ad.
Unlike precision presets this does NOT change precisionQA, source policy, shader
generation or renderer settings. Exactly two reversible expressions change:
ordinary loopback/unique manual burst admission, and control setup without
invoking precision warmup/setup. All other published JS bytes remain unchanged.
Character/CSS hashes remain exact. Reject missing/extra/fake bundles, changed
revision/digests and multiple/nonroot HTML bases. Independent review found those
guards missing initially; fixed and regression tested.

Actual existing Chrome3/tab1570324723 ran `public-earth-profile-20261105-v2`.
Stage receipt and manually retained DOM numerical summaries:
`docs/evidence/public-earth-profile-{staging,summary}-20261105.json`.
Current tool reproduces the two actual v2 changes byte-for-byte. v1 did not show
the button because precisionQA also guarded control creation; no v1 cost claim.
v3 adds DOM-only report/settings download helper, unit tested but NOT browser
accepted this turn. No engine/runtime source or default was modified.

Previous precision presets alter renderer admission, while idle ordinary RAF
was about1Hz despite DOM visible/focused. One idle nvidia-smi observation:
P8/390MHz/405MHz memory. Never report those idle timings as foreground FPS.
The existing fenced burst runs240 submitted frames; final rolling120 samples
are measured separately from compilation. Burst is explicitly NOT foreground
FPS and serial fences do not prove normal CPU/GPU overlap. No locked clocks.
Original native game remained open, no new terminal/server/window was launched.

## Actual Results

All required scene passes ready before final cost runs; global/fine/point
terrain/Jolt and imagery retained. Pixel scale2, AA/upscaler on, ray solver,
analytic shadows/CPU BVH, smart reflections+reflection shadows,140m reflection
distance, atmosphere/adaptive atmosphere on, DOF off, motion blur35%, autoISO on.
These controls were read from DOM after reflection restoration.

| View | GPU median ms | Specular ms | CPU median ms |
| --- | ---: | ---: | ---: |
| Downward5km, lat23/lon0 | 6.619136 | 1.703936 | 1.8 |
| Downward350m datum, lat23/lon.05 | 6.979584 | 1.703936 | 1.8 |
| Actor, reflections ON | 21.233664 | 9.043968 | 9.5 |
| Same actor vicinity, reflections OFF | 12.058624 | absent | 9.4 |
| Actor, reflections restored | 20.316160 | 8.388608 | 10.1 |

Actor ON/OFF Trace4.194/4.260ms, Direct2.359/2.425ms, aerial producer2.228ms
both and aerial resolve1.049ms both. CPU shadow BVH3.9ms in both. This is strong
scoped reflection-cost attribution, NOT a bit-exact scene pair or optimization:
the OFF image intentionally omits a requested feature. Restored run potentially
overlaps final Node tests; use it as restoration, not clean paired admission.
Initial black frames used wrong datum height/unlit view and were discarded.
Downward images are largely uniform desert, not useful city/prop quality proof.
Actor image remains in dark house; W movement preceded its last120 samples.
No outdoor image acceptance, locked camera/date, raw timestamp/sample archive,
Mac/native/VR acceptance, new renderer speedup or public deployment claimed.
Summaries alone cannot be used as a replay input for future shader optimization.
Console error query empty. Reflections restored ON and scene stopped to menu.

## Checks And Next Action

5new tests plus4existing burst scheduler/lifetime tests pass. Final full Node
3738PASS/24SKIP/0FAIL66.684s with existing Naga validator. No Rust/build claim.
One Codex explorer reconciled public/staging provenance; one Codex reviewer
reviewed tool/test scope. Both closed; no paid Cursor retry under breaker.

NEXT use the actual actor/reflection bottleneck, not another primary terrain
prepass prototype. Candidate acceptance must retain visible output and compare
wholeGPU+CPU cost with normal source policy, after readiness and without Node
tests/compilation concurrently. Existing GPU character-shadow backend is a
specific pending A/B opportunity for3.9ms CPU refit, NOT presumed faster/default
accepted. Consult ledger before any shader change; many specular prototypes are
already cost-closed. EarthFPS and NVIDIA compilation goals remain OPEN.
