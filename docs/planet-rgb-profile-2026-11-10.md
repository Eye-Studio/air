# Current selected-source planet RGB profile

## Findings and scope

No timing/provenance/error inconsistency found in the retained records. This is
an offline preservation and independent verification of an already terminal GPU
run, not a new GPU trial, optimization, before/after comparison, or game-FPS result.

Source metadata identifies selected revision
`d3da5fd28fa633843cd76dfa3fccbba641558980`, `trackedDirty:false`, `explicit:true`.
The five frozen renderer/RHI source files match that Git revision after CRLF
normalization (checked with `git show REV:path`). The diagnostic GPU harness and
capture-readbacks helper are absent from that revision; their exact separately
frozen bytes and original report hashes are preserved, not attributed to Git.

## Retained measurement

The owner exited 0 with passed=true, no signal/deadline/kill error, elapsed
98894.5223 ms. The probe reports passed=true, errors=[], 12 pipeline compile
records, single-point-v3 capability and a 512x320 controlled frozen sequence.
Adapter: NVIDIA RTX 3060 Ti, Ampere, D3D12 driver 32.0.16.2114.

The fixture records real Copernicus GLO-30/ETOPO input, ready point-detail status,
relief v3, 4 m grid spacing / 256 cells, and successful 1052676-byte point fetch.
Fusion and directional-bound settings are preserved in params.json; the LAN
diagnostic origin is not proof of ordinary browser residency.

| Sequence | Terrain | Grouped median ms | Profiled median ms | Solar leaf median ms |
| --- | --- | ---: | ---: | ---: |
| Queued | resident | 17.661952 | 17.530880 | 7.995392 |
| Queued | relief-only | 17.268736 | 17.137664 | 7.995392 |
| Paced | resident | 18.153472 | 17.825792 | 7.962624 |
| Paced | relief-only | 17.039360 | 17.203200 | 7.864320 |

Queued: 64 samples/mode/terrain, first 16 warmups excluded (48 retained).
Paced: 20 samples/mode/terrain, first 4 excluded (16 retained). All warmups are
archived. Stage profiling has 23 intervals: primary, direct, four tiles of five
specular leaves, atmosphere. Sum matching tile leaves within EACH frame before
taking the median. Summing stage medians is not the grouped whole-sequence
median: timestamp gaps, separate executions and median nonlinearity matter.

Queued grouped min/p90/max: resident 16.711680/18.350080/18.612224 ms;
relief-only 16.252928/18.087936/18.546688 ms. First/last-half medians:
resident 17.891328/17.596416 ms; relief-only 17.072128/17.530880 ms.
Profiled/grouped median ratios are 0.992579 and 0.992410, not proof of negative
observer overhead. These are separate sampled sequences with drift/quantization.

## Archive and reproduction

`docs/evidence/planet-rgb-profile-20261110/profile.json.gz.base64` is a bounded
638745-byte ASCII base64 gzip capsule (including final newline), SHA256
`d47b79806b793536049634461c2453144a8305e30316084c67eb4fd9db0ed275`.
The test authenticates decoded gzip bytes (SHA256
`ff02e543fbc456737b6b17c94b183e5e67788f93a381bedb5fbb66e6d110e6fc`),
so Git LF/CRLF checkout conversion does not invalidate the binary evidence.
It retains exact owner/stdout/stderr, all probe JSON, frozen JS/MJS/WGSL sources,
frame uniform and all 336 profiling u64 timestamp buffers. Every retained entry
has byte count and SHA256; all original report pins are accounted for.
Large scene/image/scratch buffers are explicitly omitted with verified original
hash/size inventories, not substituted or represented as independently decoded.

Run only the focused offline test:

```text
node --test tests/planet-current-profile-evidence.test.mjs
```

The test checks archive integrity, original pins, source metadata, owner/errors,
fixture/settings and independently decodes every raw u64 interval. It recomputes
frame medians, per-frame tile sums, tails/drift and observer ratios, cross-checks
the existing summarizeRegionalProfile helper, and rejects corrupt ticks, stale
revision, injected GPU errors, deadline failure and incomplete sample sets.
The helper's `--pack ROOT` emits this archive format to stdout without GPU access.

Evidence levels: source/provenance and historical measured GPU timestamps are
verified offline. Historical compile/error outcomes are retained, not rerun.
No new compile/build/GPU/browser/visual/full-suite checks were performed. Omitted
scene packet contents and image/omission witnesses cannot be independently
revalidated from this bounded capsule. No ordinary gameplay, animated scene,
presentation, full FPS, native/Metal parity or optimization claim follows.
