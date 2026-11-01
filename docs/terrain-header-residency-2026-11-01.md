# Terrain Header Residency

## Fix

`engine/terrain/gpu-packet.js::createUploadState` previously uploaded the same
128-byte header every frame, including a disabled patch. Atlas members repeated
this independently. The actual prior static Solar control's +240 revision over
240 submissions therefore did not establish changed terrain content.

The uploader now validates and subtracts f64 origins before rounding offsets to
f32, compares those values including signed zero against its private last
successful header, and skips identical writes. Changed offsets still upload the
full header; new patch identity/revision still uploads the full packet. The
cached header advances only after callback success and cannot alias callback
arrays. No sampling, shader, collision, visibility or terrain resolution change.
The atlas inherits the same policy while preserving per-member offsets/retries.

This shared JavaScript packer is available to browser and native authoring;
it does not claim that the Rust per-frame uploader uses this JavaScript owner.

## Evidence

Baseline file blob a703d18c75924a4351e3083f53b99589aff724cb is identical in
candidate HEAD before the fix and origin/main at d91e1584. A scoped release can
therefore publish this fix without unrelated experimental renderer changes.

Full candidate suite before the final private-cache review hardening:
2960 tests /2934 passed /26 skipped /0 failed,57.651s. Final six focused tests
pass, including 240 static frames, moved/returned rebases, f32 ULP equivalence,
signed zero, enabled/disabled/revision/identity transitions, full/header failed
write retries, callback alias isolation and atlas0/1/2/1/0 membership.
Seventeen targeted geometry/native-binding/publication tests also passed before
the added alias/transition cases. Independent Codex review found the callback
alias gap; the final implementation fixes it with a private pre-write snapshot.

Actual Chrome3 existing tab, isolated HTTPS `tests/terrain-upload-gpu.html`
with current source staged in a private namespace, no scene shader compilation:
PASS,240 fixed +240 moved updates,3 total queue writes/400bytes,36 readback words
exact,0 WebGPU validation errors and console errors empty. GPU resources are
destroyed after the check. This proves upload behavior/bytes, not whole-scene
performance, image quality, native runtime parity or production delivery.

## Open Gates

This is a small CPU/queue traffic correction, not the fix for the expensive
planetary Solar/atmosphere shaders. Do not infer any FPS gain. The old rejected
cost control is not retroactively valid. A new scene-level cost run must verify
meaningful generations and other still-untracked resources separately.
Publication CI and exact HTTPS source checks must identify their own revision.

## Scoped Publication

Research source9778c6ee was pushed to its branch. Production commit
1b5f3774e96860e41e5faf027ad251c98a6a1412 is a direct child of remote main
d91e1584 and changes exactly four paths: the uploader, its two tests and this
receipt. No unrelated renderer or diagnostic-host changes were promoted. A
separate Git index produced the release tree; the candidate normal index SHA256
stayed77c26dd07a0d2ab73f070ff95ced7723e797f46bd9b9e6cc277dd5398ff9f598.
Dirty main/root worktrees were not reset or committed.

Deploy41263264312 completed SUCCESS. Independent trusted HTTPS verification
confirms revision1b5f3774, builtAt2026-11-01T02:01:41.637Z, app37cfed12c7,
character1b9d9fe04d/stylesbe87, matching content hashes and declared UI assets.
Same Chrome3/tab1570325110 opened the actual public GROUND scene menu with no
console errors and no game/GPU scene started. This verifies delivery/menu only,
not a public scene's GPU output or FPS. No manual rerun or extra Telegram test.
The packer is bundled/minified/obfuscated: its standalone engine URL404 and
literal source substring absence do not establish missing code or exact source
byte equality. The release verifier proves the stated build/bundle scope only.
Actual GPU result retained in
`docs/evidence/terrain-header-residency-2026-11-01/gpu.json`.
