# Box Material Reachability Screen

## Decision

Do not implement a material-deferral shader candidate as the next Earth FPS or
Solar compilation fix. Actual pinned frame217 has 13 active boxes; all material
IDs are zero. In the exact captured Expand function, `applyLabBoxMaterial`
returns before UVs, differentials and texture sampling for every one of them.
The captured Solar stage does not contain this material function. No shader
edit, pipeline compilation, GPU benchmark or production change was needed.

This does NOT establish that box intersection, call/branch/register overhead or
all material-related compilation cost is zero. It does not apply to the Lab
scene or future textured boxes. It rules out the proposed removal of repeated
material-body/texture work as a supported explanation for this captured Earth
workload; it is not measured query-frequency or GPU-time attribution.

## Evidence

`tools/survey-box-materials.mjs` verifies pinned original frame217 SHA, validates
the capture, binds active count and 24-f32 box stride, and checks the exact
1236-character material function SHA before interpreting IDs. JSON retains
capture, Expand, material-function, uniform and box hashes, all 13 values and
limits: `docs/evidence/box-material-screen-20261105.json`.

Reproduce with Node, supplying absolute original capture and NEW output paths:

```text
node tools/survey-box-materials.mjs CAPTURE.airspc NEW-REPORT.json
node --test tests/box-material-survey.test.mjs
```

The focused test covers strict 0.5 threshold, inactive-slot exclusion, zero
count, bad counts/extents and nonfinite active IDs. One test passes. This is a
tools-only check, not a full-suite rerun or application/native build.

Independent read-only Codex history review found no exact previous material
deferral trial, but the closed body-query scheduling receipt already disallows
a material rescue; box broadphase likewise failed its cost gate. Neither proves
the current zero-ID fact; that comes from the new source-bound capture survey.
Reviewer closed; no paid Cursor retries or GPU/app/server launches.

## Next Boundary

The newly observed browser DXC activity remains separate from native Naga/debug
DXC's AlwaysInliner profile. Inspect a faithfully matched browser compiler
representation/toolchain before attributing Chrome delay to that native pass.
Do not repeat phase-only logging, closed terminal-inlining or cache-reset trials.
Primary Earth FPS, NVIDIA startup and the full product goal remain open.
