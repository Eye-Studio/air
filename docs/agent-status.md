# Agent Handoff

## Current Worktree

Use C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl,
branch codex/rocket-world-release-20261025. Primary dev/gl is dirty and preserved.
Previous turn was PROGRESS, not completion. Full goal remains ACTIVE; acceptance
is docs/platform-parity-goal.md, including native parity, water/world, XR,
performance and rocket mission. Do not shrink scope to the shader checkpoint.

## Latest Result

LATEST: Direct now has a separate solar visibility pass; read
docs/direct-solar-visibility-2026-10-25.md. Five stages/depth1, scalar at former
padding byte140; same816B ABI, no added rays/samples. Full1240tests1239PASS1SKIP,
Naga/assembly/build pass; two later timer tests also pass. Actual GPU reference
Direct12cases/30RGB words exact0, both omitted-stage controls caught; Glass and
Specular regression exact0. Ordinary app96fe image/all base readiness/errors[]
accepted, grouped GPU18.87ms/about53FPS. Recovered old c37 ordinary startup too;
previous UI stop was not an app crash. New stage diagnostic appae18 has no
query overflow after opt-in240-pass limit (normal96 unchanged): GPU19.40ms,
prepare2.56/local0.66/visibility3.15/color1.31/compose0.59ms. Glass1.64,
specular3.54,atmosphere3.47ms. Fullready/errors[]/image accepted,120 samples.
Visibility compiles1.4-1.7s/color9.5-10.9s/local~12s, not controlled cold A/B.
No native rerun/public promotion/100FPS claim. Codex Avicenna independent tests
integrated/reviewed, worker closed; no live jobs or paid retries.

Previous: Direct also uses the shared local/solar generator; read
docs/direct-split-lighting-2026-10-25.md. Same816B ABI and per-pixel leaf loop,
four stages including solar. GPU Direct12cases/30RGB words exact0 + missing-solar
control caught; Glass/Specular regression still exact. Full1227PASS/1SKIP before
worker file, then4new tests PASS. Naga/build/assembly PASS, app917bbbed96.
Cursor direct-split-tests-20261025-v1-387bc8d7 timed_out120.699s/one allowed file,
reviewed/integrated with VM-array fixes, no paid retry/live worker.
Ordinary Rocket startup requested, but final image/time/errors NOT accepted:
Windows UI control stopped at URL-confidence enforcement during foreground
activation. No bypass/restart/security change. Reobserve the same browser tab
when permitted; do not treat the tool stop as a proven app/GPU crash.

Read docs/split-lighting-stages-2026-10-25.md. Glass/specular now have five shared
stages: prepare, expand, local lighting, solar/sky lighting, compose. Both phases
come from canonical shadeInternal; same3024/1024B records,12/4 disjoint lanes,
Beer after solar and preserved night-side multiplication. Readiness waits for all.
GPU60cases/348RGB words exact0 versus unsplit reference; missing-solar controls
caught. Full1227tests/1226PASS/1SKIP. Naga/build/assembly PASS. Ordinary Rocket
app.c06a3aa7e6 image/all base reflections/errors[] checked, but HUD1Hz is not FPS.
Glass20.182+24.235s/specular19.870+25.545s observed; not controlled A/B speedup.
Native graphics-only check +4 probe unit tests PASS; no native runtime/parity.

## Next Unmet Gate

Direct first-frame path now observed; local/color still~10-12s compilation.
Next reduce measured Direct cost (prepare2.56/visibility3.15ms) without changing
sampling or output; investigate absent-water scratch/prepare specialization,
but no compact-record fast path is implemented. Need matched image/negative
controls and foreground CPU/GPU evidence. Broader release/native gates remain.
Native renderer remains monolithic and rocket stage art/mission is unfinished.

## Delegation And Ownership

Cursor split-lighting-stage-tests-20261025-v1-7fb072d1 terminal timed_out180.644s,
one allowed test file/no violations; reviewed/integrated with coordinator fixes.
No paid retry. Codex Boole bounded review completed/no correctness findings,
closed. No live workers. MCP Cursor can be primary-root-bound; use this tree's
own tools/air-agents.mjs and inspect reported workspace/HEAD.

## References

Rocket menu/runtime: docs/rocket-menu-release-port-2026-10-25.md,
docs/rocket-live-world-2026-10-25.md, docs/rocket-launch-contract.md.
Compiler admission/water capability: docs/pro-compile-admission-and-water-2026-10-25.md.
Leaf ownership candidate: docs/leaf-lighting-dispatch-2026-10-25.md.
Broader implementations/evidence: skills/feature-map.md. Older handoffs remain
in Git history; durable feature documents are authoritative only after recheck.
