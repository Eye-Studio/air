# Parent-Fine Full Solar Creation

## New Gate

Completes the production-pipeline gate after `parent-fine-source-2026-11-01.md`,
not a repeat of the old overview-v1/no-fine experiment. The new specialization
retains the real primary fine ERP window. No source capability is selected by
the game yet; no terrain/physics/quality policy or public shader was changed.

`tools/stage-parent-fine-compile.mjs` builds the entire current production
SpecularSolarLighting module from checkpoint
fe0dfd48d91fe9965fb42ebd2311b641301a7361. Shared RHI resource contracts supply
the real scene/Specular/scratch layouts:8 storage buffers and7 storage textures.
Params are dry/clear, global terrain/world enabled,32 spheres, published
directional bounds, line lighting disabled. Both arms use identical layouts.

## Actual Observation

Existing Chrome3/tab1570325110, trusted local HTTPS, one candidate-first then
reference sequence on one WebGPU device, with no scene dispatch. All81 source
blobs checked against fe0, shader hashes verified in the page. Exact original
served fixture SHA256:
8bf713b0304dbeb2006a3692120283db14a5c26ffb598cce55c14fca59e24269.

| Complete Solar Module | Characters | Semantic Check | Pipeline Total |
| --- | ---: | ---: | ---: |
| Fine-parent candidate |70415|13.8ms|12180.4ms|
| Full reference |87474|17.7ms|95751.7ms|

Observed approximately7.86x lower creation wall time in this pair. Both completed,
validation/console errors empty and the diagnostic device destroyed. Driver
cache/order/system load were uncontrolled. This is NOT a guaranteed cold-start
ratio, total scene startup, GPU execution/FPS, image quality or native acceptance.
The browser adapter identity was not captured in this original page; the prior
RTX3060Ti/Vulkan numeric fixture is a separate observation, not its identity.

Exact fixture and report are retained in
`docs/evidence/parent-fine-production-compile-2026-11-01/`. Module SHA256:
candidate d08069ed46651fe4a31e10c72e73d2288090cffeb2addd6db74f585181d1e13a;
reference758557e95df33d2b145b33d9b14f2fc2c88c9f69b3a704df2f8c376f868aa631.
Do not repeat this unchanged pair to manufacture another milestone.

## Follow-Up Harness Hardening

Independent review found provenance and failure-cleanup gaps in the initial
harness. The stager now imports from a unique temporary tree containing only
verified owned file bytes, avoiding source rereads/ESM cache drift. Cleanup
checks that the resolved path is its own temporary directory before removal.
The page verifies a stamped SHA256 of the complete fixture, not just shaders;
device loss cannot report PASS, and error-scope cleanup rejection still destroys
the device. Future artifacts also record adapter.info explicitly.

Five focused tests pass: frozen-source output retains both exact observed
module hashes and layouts; layout-only mutation rejects; normal success,
compiler+cleanup failure and device loss preserve lifecycle. Full suite2978:
2951 pass/27 skip/0 fail,61.393s before the final adapter metadata addition;
five focused tests pass afterward. No shader or production runtime source
changed in these harness fixes. Actual GPU results above came from the
PRE-hardening page, not a runtime test of the hardened failure paths. No GPU
rerun was performed merely for harness cleanup.
The initial frozen-source reconstruction test actually executed and reproduced
the observed hashes. Routine CI now checks the retained exact fixture instead
of requiring old Git history or an unchanged current checkout. Reconstructing
from source is explicit via AIR_PARENT_FINE_FROZEN_ROOT; this avoids breaking
ordinary shallow-clone tests when future RHI source intentionally changes.

## Decision

Production creation gate is positive enough to proceed with explicit capability
bank integration. It does not justify default activation. Register the exact
logical parent-fine schema in the shared source selection and cloud-capability
banks, with atomic owned packet/all-eye binding/history publication and full
fallback when point/second-window data arrives. Then verify ordinary Orbit
fine residency, approach/upgrade, actual image/HDR and complete frame cost;
preserve native/shared-source and public delivery gates. Current public stays
1b5f3774. No new public deployment from this compile-only candidate.

After observation the same tab returned to public GROUND menu, no game/compiler
or diagnostic GPU device remains live. No extra tabs, servers or native windows.
