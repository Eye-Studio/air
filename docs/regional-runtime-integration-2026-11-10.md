# Shared Regional Runtime Capability

## Layer Boundaries

The qualified parent-v1 source now lives once in
`shaders/webgpu/regional-relief-source.mjs`. Browser modules and native shader
assembly register it through `regional-relief-registration.mjs`. The old
`tools/research/regional-relief-source.mjs` is only an adapter/reexport; it no
longer owns a shader or packet validator.

`engine/terrain/relief-source-capability.mjs` owns strict packet admission.
`assertRegionalReliefPacket` accepts exact owned parent-v1 coarse/primary-fine
payloads, returns a frozen descriptor and rejects point, camera, parent2, poison,
padding and incompatible geometry. Only explicit adaptive selection returns
`regional-v1` for fine packets. Legacy/point-pair routes and v3/v4 stay unchanged.
Turing implemented these two schema/test files independently; agent CLOSED.
No paid Cursor task was run while its provider circuit breaker remains closed.

The shared manifest recognizes `regional-v1` for all pass/transport factories.
WebGPU RHI validates direct uploads before scene buffers/history change, and
uses the existing source+packet publication transaction for upgrades. Regional
source also accepts overview packets without compiling a smaller bank; real
v3/v4 upgrades still require their complete bank before publication. Rollback,
cancellation, both-eye ownership and late cloud/reflection/DOF demand remain
under the existing transaction lifecycle, not independent feature scripts.

Atmospheric aerial-field reuse is preserved: regional transport borrows the
same canonical full-clear producer/resolve pair as point transports. These
unchanged full source shaders support the admitted packet and remain in their
own bank; cloudy views retain the existing exclusion/fallback policy. Regional
selection must not silently disable this existing performance feature.

## Verification

All five current runtime Direct WGSL modules were compared byte-for-byte with
the ACTUALLY executed GPU candidate from the preceding archived qualification,
using its exact captured parameters. Receipt:
`.air-agents/regional-runtime-retained-identity-20261110.json` (five matches).
This retains prior32HDR-frame/169fine-height evidence; it is not a new ordinary
game execution, renderer frame-time sample or native-window acceptance.

`tests/regional-runtime-source.test.mjs` validates actual Naga modules for
Direct/Glass/Specular/Glossy and trace/atmosphere/indirect/output, including
cloud+line, water+line and directional-relief variants. It also checks graph
ABI/schedule identity and shared registration. Default full/overview/point WGSL
is not replaced by a newly copied implementation.

Focused schema/source/bank tests50PASS; final historical/aerial/upload/source
tests43PASS. The larger regional Naga matrix passed separately. Browser ESM
module bundle builds with zero warnings to `.air-agents`, without touching
production dist. The first IIFE-only diagnostic had an import.meta warning;
it was not used as a valid browser build or loaded anywhere. ESM is the checked
format. Assembly/name check PASS, not a GPU compilation result.

Initial full suite:6595tests/6556PASS/38skip/1failure in279.330s. The failure
was the historical Lab loader snapshot gaining the regional registration, not
a changed archived frame. A whole-file hash-guarded inverse now removes only
the reviewed registration lines; original archive hashes/images remain intact.
Regional manifest changes likewise compose with the earlier stellar/tick
inverse. Host-revision fixture capture retains its original76841e21f base and
before hashes while recording reviewed current host additions. Do not repin
old rendered outputs or claim those old frames execute the new feature.

## Open Acceptance

The published/local5d7cdb86d build is NOT replaced. No production release build,
deployment or browser/tab interaction occurred here. Game initial selection
does not yet admit regional as a new default. Existing adaptive data owners can
request the new capability on a later compatible regional publication in the
source tree, so a future release must qualify that transition end-to-end too.

Native assembler registration uses the same generator, but existing native
profile selection/export defaults have NOT been switched to regional. Native
window and Metal/Vulkan runtime parity are still open. No new UI/QA flag was
added. Full original goal remains active, including ordinary full-frame startup,
image/frame-time and scene effects/geometry/water/platform acceptance.

Next run the integrated capability through real primary/reflection/atmosphere
GPU owners and native profile export, then a controlled ordinary owner startup
and performance check before a selected release. Do not turn Direct-only cost
or Naga success into a whole-game FPS claim.

Final regression run:6596tests/6558PASS/38skipped/0fail in277.302s, owner43201
terminalexit0. Sequential offline gl-native Cargo check PASS18.23s with58existing
warnings, owner27167 terminalexit0. No GPU/test/worker handle remains live.
Durable source identity, Naga, focused and aerial host receipts are under
`docs/evidence/regional-runtime-integration-20261110/`. Full logs are retained
there compressed; this is not a production deployment receipt.
