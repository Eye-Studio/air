# Resident Prefix Candidate: Not Promoted

Previous goal turn was progress: b4aa8c9f2 established the actual512x320 primary
camera and the expensive secondary/body-query stages. This checkpoint implements
and measures a conservative early-return candidate; it does not fix the full
performance problem or complete the project goal.

## Exact Method

Canonical `intersectGravityBodyHit` and its distance-only sibling currently
search the global surface before the resident mesh. If a resident hit is known,
and ONE active resident patch masks every possible body root from0 through that
hit, the resident hit must win: earlier/equal global roots are masked, later
roots are farther away. This does NOT substitute an atmospheric miss for an
unshifted scene miss, lower geometry quality, change sample count or remove Sun
occlusion queries. Any uncertainty retains the original exact fallback.

`shaders/webgpu/resident-prefix-certificate.mjs` is a resource-free shared WGSL
factory plus an independent CPU predicate. It encloses the whole ray prefix
on an outward integer lattice, transformed into patch XZ, with derived rounding
bounds. It rejects uncertain boundaries and requires robust sign-coherent
positive hemisphere terms. Explicit bounded f32 domain, no nearest-rounding
assumption, and no guessed misses. Tiny/subnormal components, distant local
coordinates, long prefixes, small bodies and unsupported hemispheres fall back.
The source documents integer overflow bounds and the16m rounding enclosure.
See the [WGSL accuracy/reassociation rules](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).

`tools/research/resident-first-body.mjs` computes each canonical resident query
once before the global query. Only a positive exact resident hit with a true
certificate returns early. Original global/sphere selection, masking and final
winner code stay intact; source drift/namespace collisions reject construction.
The wrapper validates v1 payloads/v2 directories, but the actual GPU camera
uses a v1 packet; v2 runtime acceptance is not implied.

CPU qualification includes1000 admitted randomized rotated fixtures, adversarial
rounding/edge/hemisphere cases and authenticated current Earth inputs. All53567
retained primary floor prefixes admit;64 independently reconstructed resident
mesh endpoints differ by at most2.97micrometres. This shows nonvacuous real input
coverage, NOT an executed secondary-query branch counter or a universal proof
by sampling. The source-level derivation is conditional on the documented
bounded operation model, actual f32 inputs and immutable resident data.

The initial tiny-axis concern was checked against actual uploaded packet bytes:
its zero components are exactly zero, not inferred tiny values from F64 scene
metadata. The practical acceptance count above uses that authenticated F32
packet; no domain expansion was made just to pass the test.

## Actual Matched GPU A/B

`tools/resident-prefix-cost-gpu.mjs` compares original and candidate owners over
the same authenticated actual primary G-buffers, frame, terrain and relief from
`indirect-primary-frame-20261109`. Both owners keep the unsupported sky domain:
exact fallback only. No primary/direct/optics/post/presentation timing is included.
One warm frame per role, six measured pairs with alternating order; output
poison and readback on EVERY sample. Candidate utility allows one F16 ULP;
observed all12 outputs are byte-identical to the retained original (zero ULP).

Owned D3D12 child34196/session20221 exit0,56.4920722s, GPU errors0. NVIDIA3060Ti.

| Component | Reference | Resident First |
| --- | ---: | ---: |
| Indirect GPU median |34.89792ms|33.718272ms|
| traceLane pipeline creation |13.3894s|20.5428s|
| root pipeline creation |5.9152s|11.6181s|
| all eight pipeline creations |19.5213s|32.4207s|

Scoped steady-state improvement about3.5% is insufficient, and compilation
regresses substantially. REJECT default promotion. Do not add a game setting,
enable it in the browser/native graph or deploy this as the performance fix.
Do not repeat this unchanged workload or sweep margins to manufacture a win.

## Evidence And Next Work

`docs/evidence/resident-prefix-cost-20261109` retains76 artifacts using20new
gzip blobs/105532bytes and33 authenticated sibling blobs, avoiding duplicate
multi-megabyte Earth inputs. Independent tests reconstruct every raw output,
timestamp/order/median, compile record and resource retirement; negative controls
reject poison/nonfinite fields, wrong metadata, changed output and zero timings.
The process receipt is explicitly coordinator-reported; empty child logs alone
are not independent process verification.

Review found a missing final late-error check after cleanup. The one-line CPU
success gate was added AFTER the GPU run. Executed bytes remain immutable;
the receipt stores the post-run source and authenticates exact reversal. Actual
raw errors are empty and pass that stricter offline gate; this is not a new run.

Final full Node session63573 exited0:5738passed/38skipped/0failed,124.153s.
No game bundle/Cargo run: browser/native source selection remains unchanged.
Targeted LF attributes preserve pinned helper/QA-source bytes on Windows/Mac;
raw receipts keep their original bytes. Agentcomplete/closed; GPU handle terminal.

Next prioritize the dominant sky-going rays rather than optimizing resident
hits again: measure qualified atmosphere producer+consumer or a budgeted,
temporally reconstructed indirect estimator. Any ray-budget change must retain
unbiased energy, true visibility, depth/motion rejection and optical ordering;
do not silently trade the requested lighting for ambient fills or fake misses.
The current35ms exact route remains unadmitted for fast default rendering.
All original water/geography/optics/native/mobile/XR/game gates remain active.
