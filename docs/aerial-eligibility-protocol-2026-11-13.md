# Pre-Resolve Aerial Eligibility Diagnostic

Question: why does mixed-horizon resolve remain expensive after CPU admission
and plane support candidates failed? No more speculative threshold changes.
Use unchanged quarter candidate9516f7a29 with ORIGINAL raw-depth2m producer gate,
not plane-support08f61c88c. This run is a new resource diagnostic, NOT a repeat
cost qualification. No WGSL, camera, density, source or integration changes.

Opt-in AIR_ROCKET_AERIAL_ELIGIBILITY=1 requires the usual isolated near-ground/
UI-lighting/camera-residency/view/Sun inputs, excludes cost/comparison and other
candidates. Five captures: view-ground plus allfour horizon states. Eight real
preparation frames per state, then exactly one armed producer. Other broad
view/Sun sweeps are skipped. No repeated ABBAAB timing or HDR trial.

Device observer recognizes exact producer group1 bindings0/2/10 and label
aerial-field-produce. It copies original hit0 rgba32float, hit2 rgba16float and
paired-texel field immediately AFTER producer end, BEFORE resolve/late rigid.
Each arm has independent padded buffers, detached bytes and SHA256 metadata.
Missing/duplicate producers, wrong shapes/formats or map/save failures reject;
cleanup destroys buffers. Texture identity remains native, not a Proxy handed
to native GPU writes/copies. COPY_SRC is added for diagnostic storage textures;
therefore none of this run's timings qualify ordinary cost/performance.

Offline analyzer classifies first geometry failure: no surface, ring, normal,
raw depth; partial quads and transport-invalid-but-geometry-accepted stay distinct.
Near-threshold CPU/GPU dot rounding is explicitly ambiguous, not claimed exact.
Actual field markers are independently counted, must be1or-1 (no unwritten data),
and unexplained valid quads reject the declared source-policy interpretation.
Examples retain pixel/depth/dot/tolerance witnesses. Counts are not per-class
GPU costs or transport error certificates. Original source and inputs remain
bound by the existing capture provenance. No post-result shader/threshold edits.

Independent Codex specialist implemented capture helper plus fake-device tests;
coordinator corrected native texture identity, integrated runner and separate
offline analyzer. Eight focused tests PASS, including invalid flag isolation.
No GPU run started before this protocol. No production/default changes.
