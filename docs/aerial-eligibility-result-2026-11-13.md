# Actual Aerial Eligibility And Orientation

Unchanged quarter9516f7a29, observer e73f1ce73. Owner4092 exit0/317914.3387ms,
no deadline/errors/diagnostics. Five exact pre-resolve captures, each hit0/2/field
hash-verified. Original producer SHA26a975dd... authenticates raw-depth policy.
All actual field-valid markers agree with offline original-geometry replay;
no unwritten field records, rings or transport-invalid accepted geometry.
Ground control40960/40960groups actually valid: nonvacuous positive witness.

Each of four horizon states has the same geometric counts (Sun changes do not
change these G-buffer admission tests):40960groups total,8060valid,20689noSurface,
122normal,2normal-rounding-ambiguous,12087depth. Actual valid pixels32240.
NoSurface groups do NOT imply expensive sky integration in this resolve.

Further OFFLINE analysis proves all12087depth failures include a member whose
depth differs by more than1%leader depth. Zero fail ONLY the absolute2m cap.
This explains why the prior plane-support candidate, retaining the1%bound,
did not provide meaningful additional support. No changed threshold/repeated GPU.

Original thresholds, different potential grouping on this one snapshot:

| Footprint | Groups | Valid Groups | Valid Pixels | Depth Failures |
| --- | ---: | ---: | ---: | ---: |
| 2x2 | 40960 | 8060 | 32240 | 12087 |
| Horizontal2x1 | 81920 | 40650 | 81300 | 12 |
| Vertical1x2 | 81920 | 16784 | 33568 | 23541 |

Independent specialist verified the raw hashes and independently reproduced
these orientation counts. Coordinator retained reproducible code and tests,
not only a chat report. CPU near-threshold normals stay explicitly ambiguous.
Potential horizontal support is NOT actual GPU admission, timing, image parity
or a radiance/visibility certificate. It doubles possible producer groups and
field height, so near-ground cost could rise relative to2x2 reuse.

Next materially different candidate: horizontal2x1 using EXACT original depth,
normal/ring/finite guards and own-lane canonical fallback. Change shader coarse
mapping AND owner allocation/dispatch coherently; no added bindings or lowered
sample count inside an integration. Validate odd image edges and raw/runtime
RGB variants. Require fresh12-state HDR/final-image and original whole-frame
cost gates before promotion. Do not retry plane/coverage tuning unchanged.

Reproduce: node tools/analyze-aerial-eligibility.mjs <extracted-root>.
Original per-state analysis files remain unmodified; offline-analysis.json adds
the later depth/orientation breakdown. Nine capture/analyzer tests PASS; flag
isolation checks also passed before execution. This run is diagnostic only.

Archive docs/evidence/aerial-eligibility-20261113/capture.zip,13882814bytes,
SHA256 dedf7ce45da33b7ef6371dbf93ceda0e466d24dd8f86d47a3bac5250b5a35a03.
No production/default changes and no owned GPU job remains live.
