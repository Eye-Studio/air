# Box Group Broadphase: Predeclared Gate

Diagnostic-only hypothesis: one conservative enclosing sphere around the captured
13-box house can skip the whole oriented-box loop for definite misses. This is
spatial-group query elimination, not another body/root scheduling, load, cache,
workgroup or LOD approximation experiment. Admitted OBB intersections, body
queries, shading, materials, workgroups, dispatches and pass grouping stay intact.

Before any candidate GPU run, the initial per-box idea was replaced by a single
group guard: thirteen almost-as-expensive guards are an avoidable cost. No result
was measured or tuned between these designs. Only the final group form is tested.

Scope: captured active-ground frame217/788x559/12tiles, original AIRSPC01 SHA
7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596.
`rhi/specular-box-bounds.mjs` derives a conservative certificate only for complete
finite/coherent near-orthogonal group data, otherwise falls back. One previously
unused box padding word is changed in a detached capture buffer for BOTH replay
arms; original file/bytes stay immutable. Ordinary browser/native packers and
shaders remain unchanged. The source transform must fail closed on source drift.

Fixed acceptance before measurements: two exact initial references, same owner/
device/resources with resident GPU restore, candidate compilation, two excluded
warmup blocks, then16alternating AB/BAblocks with4samples per arm (64each). Every
full output must remain exactly equal, including alpha and no nonfinite words.
Type7median must decrease at least5%; p95 may not worsen. Negative-control
mutation must reject, followed by restored exact outputs. This is captured full
Specular cost, NOT whole-engine FPS or authorization for production promotion.

## Actual Result: Closed / Cost Rejected

Actual frame217 has13active boxes; all13 certify a12.311524391174316m group radius.
Only box0 word21 changes in the detached3072-byte buffer. CPU tests cover
48000rays/624000original-OBB f32 queries: every rejected group had ALL boxes MISS.
Heterogeneous/degenerate/nonfinite frames fall back for the entire group. The
source transform pins both original intersection and whole-loop shape; it leaves
`intersectBox` byte-identical. Eleven geometry/capture/transform tests passed.

Reused Chrome4/tab1570324723 and HTTPS16564. Exclusive staged path
`/tests/specular-box-bounds-20261104-v1/tests/specular-browser-replay.html?real=1&candidate=box-bounds`.
No new tab/server/native window. Original capture hash verified before copying.
Original pipelines ready54.1/21.2/33.4/66.3/2.7ms; these are observed warm-cache
creation times, NOT a cold compile/startup improvement. New Expand6046.2ms.
The prepared-input original outputs were bit-exact twice, so annotation did not
alter the captured reference image on this actual GPU.

All144warmup/measured complete outputs remained bit-exact. Fixed cost result:

| Arm | n | Type7 median, ms | Type7 p95, ms |
| --- | ---: | ---: | ---: |
| Reference | 64 | 29.196288 | 40.3505152 |
| Group bound | 64 | 29.392896 | 49.9580928 |

Required >=5% median decrease AND no p95 regression: FAIL. Gain=-0.6734%, not a
demonstrated speedup or a proven permanent regression. No threshold, radius,
direction or alternate cold-scene rescue is authorized by this result. The
initial per-box form was never GPU-run and is not retained as another candidate.
The actual number of GPU queries rejected was NOT measured, so this does not
prove all box intersections are free or establish a driver/register mechanism.

Mutation of litColor pixel0 gives3mismatched half words/maxerror0.583984375;
two later references restore to exact again. Console errors empty; Close replay
finished and controls became disabled. NVIDIA617.42 RTX3060Ti was observedP8/
210MHz during the run; no clock/security/driver settings changed. Paired data
and variance do not establish foreground game FPS or Mac/phone equivalence.
Raw64+64samples and source/capture/buffer hashes retained in
`docs/evidence/specular-box-bounds-20261104.json`; their independent quantile
recomputation exactly reproduces the reported decision.

The live runner used SHA7235b4643fee29138de0174607a2c227961fa964cba45c34f8db9124e477ee02.
It labelled preparation status with the legacy body-order text despite compiling
the correct `box-sphere-reject` ID/source. Final host-only label fix has a
behavioral test and was not silently represented as that live runner revision.
Unknown/duplicate candidate URLs fail closed, no GPU access at initialization.

One bounded Codex geometry worker authored helper/tests; coordinator narrowed
the unrun per-box idea to a single group, integrated the opt-in UI and performed
actual GPU controls/cost acceptance. Worker closed, no paid Cursor retry.
Final full Node suite after the host label test:3325total/3270PASS/55skip/0FAIL,
57337.6249ms. Focused17/17PASS. Final transform hash equals the live transform;
only the runner status label and its behavioral test changed after staging.
No ordinary browser/native scene buffers, shaders, settings or public artifact
changed. This rejected diagnostic is not a production optimization.

After Close replay, verified the temporary staged capture hash and removed ONLY
that433945096-byte generated copy. The original Downloads capture remains.
Observed GPU memory3636MiB during run ->2812MiB after close (baseline2811MiB),
not a complete memory/leak certification. Staged page/modules remain for explicit
reproduction, without a ready capture or automatic GPU allocation.
The certificate belongs to exactly the annotated immutable geometry. A runtime
implementation would require authoritative recertification/retirement whenever
geometry changes, not reuse of a stale padding value. No such ABI rollout occurred.

Next useful step needs query/step attribution on the expensive actual pass or
hardware profiling, not more broadphase tuning without evidence. Primary Earth
GPU performance and full original goal remain OPEN. Keep the Nsight license/
installation gate separate; no approval was inferred from this experiment.
