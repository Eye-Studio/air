# Shared Directional Relief Bounds

## Implementation

`shaders/webgpu/ray-relief-directional.js` registers the pure shared
EngineReliefDirectionalBuilder. `ray-pass-manifest.js` applies its transform
before stage-function pruning, only to SpecularExpand. Browser RHI admits it
for dry world geometry with global relief; explicit false retains the previous
graph. Clear/cloud banks share that immutable capability. Native assembly loads
the same builder and admits it only when its input profile supplies global relief.
Native currently lacks browser relief-packet parity; no native speedup is claimed.

No new bindings, resources, dispatches, data packets, field/root changes or
quality reductions. Existing unsupported domains retain the previous scalar
bound. The helper uses version3 parentVersion1 regional ERP; version4 and absent
regional support fall back. Parent-only admission requires positive component
field and grazing direction. Point blend includes both component derivatives,
height difference over the shared reach, and both active blend-weight rates.
The outward f32 margins are empirical, not a portable rounding certificate.

## Evidence

Actual captured5052reflected rays:3947positive roots, zero root-bit differences
or GPU errors; queries75995->63616/max1025->490. Isolated ABBA3.883->1.827ms
is a microbenchmark, not frame time. GPU enclosure1384states x17positions has
zero normal violations and22799detecting negative-control sample violations.
Detailed investigation is retained in private research checkpoint5068c1a0,
docs/actual-relief-tails-2026-10-30.md; that receipt is not a runtime dependency.

Same-document fixed Earth scene, candidate/reference/candidate,240submitted
frames each (last120actual timestamps): GPU47.415296/57.344000/48.660480ms;
SpecularExpand8.192000/18.284544/8.257536ms. Whole-GPU reduction15.1..17.3%.
No timestamp truncation; visible/focused; errors[]. The decoded JPEG scene ROI
(0,180,850,740),629000pixels, is exactly equal in both candidates to reference.
This is not raw HDR, ordinary foreground FPS, locked clocks, or all views.
ROOT evidence prefix docs/evidence/planet-regression-isolation-2026-10-30/blend-erp-.

New integration tests prove byte-identical final WGSL to the GPU-tested tools
candidate, all five stages across dry/full and clear/cloud profiles, including
20actual Naga validations. Factory omission/explicit-OFF leaves prior graphs
unchanged; invalid capabilities, source/dependency drift fail closed.

## Remaining Acceptance

Clean main-based6e48acf7 runtime build passed (146.4s), as did the assembly
validator and offline native cargo check (30.13s,52warnings). Native was not run.
Clean final suite:2460total/2459pass/0fail/1skip/61.913s with actual Naga.
Four existing exact-forwarding tests now require the added capability; an
immutable-policy test covers all world/water/relief combinations and invalid
types. Initial clean-copy dependency-path failures were environment setup,
resolved by reusing the installed node_modules, not by skipping assertions.
ROOT logs .air-agents/relief-directional-main-{tests-fixed,build-fixed,native}.log.

Clean ordinary-bundle QA (no comparison wrapper) also completed240frames:
wholeGPU47.546368ms/p9549.4239744, Expand8.224768ms; the same629000displayROI
pixels match reference exactly, errors[]. Earth->Menu->Orbit->Menu->Lab->Menu
startup checks completed without errors. Orbit/Lab are startup-only checks,
not comparative image/FPS acceptance. During Earth burst, nvidia-smi reported
RTX3060Ti/P0/1890MHz SM/7001MHz memory; other-workload isolation is not proven.

## Public Delivery

Runtime3ff2ca6d2a650325ae7be59ed3deec7581852ff0 was pushed to main.
Deploy41116845589 succeeded, build226s/deploy40s on fsaint-vps-2; no retries or
extra Telegram tests. HTTPS verifier confirms exact revision, page references,
bundle content hashes and declared UI assets. Public app.1791b5585f.js differs
from local app hash due build output; source revision and verifier scope are
explicit. Actual public GROUND menu opened without errors in the existing tab.
No public scene GPU/FPS or Mac/iPhone/native rendering claim follows from this.
Evidence: blend-erp-deploy.json, public-release.json, public-menu.jpg and
public-menu-errors.json in the evidence directory above. Ordinary bundle source,
timing and transition receipts are blend-erp-production-*.

Cross-adapter performance and ordinary/public full-scene quality remain separate
gates. This is not final Earth FPS,
whole-planet data quality, native parity or completion of the overall goal.
