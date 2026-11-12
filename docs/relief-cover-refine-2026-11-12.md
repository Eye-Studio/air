# Cover-first field refinement (OFF)

## Method And Invariants

`tools/relief-split-source.mjs` exposes strict `envelopeCover` and
`refineCover` QA modes. Four small pipelines execute radial, actor point,
parent, camera point and composition stages. Cover results are copied on GPU
to a distinct immutable 96-byte-per-row snapshot before five exact stages.
Only complete policy-1/2 rows with finite ordered strict-sign field intervals
skip refinement. UNKNOWN, pending, invalid and zero-touch bounds refine.
Other experiment modes cannot share the refinement binding.

Default generated sources remain byte-exact against the archived split source.
This is the existing finite-angle/opaque-parent-elision diagnostic graph, NOT
proof for the canonical renderer's graph or continuous ray visibility.

## Actual Execution

`node tools/relief-cover-refine-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/relief-cover-refine-gpu-20261112`

RTX 3060 Ti/D3D12 child25852 exited0 in42.121s. Five batches each checked2461
rows:819 refined,1642 unchanged; final1912positive/3negative/546UNKNOWN,
zero straddles. Selected exact80-byte prefixes match the exact monolithic
reference; skipped full96-byte records match cover results. Poison control
restored selected row5 and preserved deliberately corrupted skipped row0.
Control output is never accepted as scene data. No validation/device errors;
13 resources destroyed.

Whole ten-pass GPU intervals, including snapshot-copy gap but excluding
readback:8.323072,8.257536,8.388608,16.908288,17.432576ms. Late batches slow
substantially; no paired speed/FPS/P95 acceptance. Eight pipeline API prepare
times range1.124..9.566s and sum about40.3s. This does NOT solve startup.
Snapshot gap quantizes to zero in early batches, not a claim of free copying.

## Evidence And Limits

`docs/evidence/relief-cover-refine-20261112` retains raw work, timestamps,
WGSL, source snapshot, diagnostics and process owner:204533bytes,
SHA256 `c8b23eba91c68b989f56d7cd25f4769ce0b600171f77714bacc21d63d624c75a`.
`tools/pack-relief-cover-refine.mjs` rechecks raw merged/coarse outputs and
total timestamps against authenticated cover/exact reference archives.
The runner's later CPU-only reference-length/channel assertions were added
after the execution snapshot; WGSL and GPU ordering are unchanged. Packing
used these stronger assertions without rerunning GPU.

This is inactive QA only. No production renderer integration, ordinary browser
Rocket3FPS resolution, mobile/native parity, or deployment is claimed.
Next work must address compile cost and canonical-graph compatibility before
considering integration; do not repeatedly rerun this unchanged experiment.
