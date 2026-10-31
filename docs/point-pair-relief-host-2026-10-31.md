# Shared Point-Pair Host Integration

## Source And Ownership

Successor to point-pair-relief-source-2026-10-31.md. The validated transform now
lives in shaders/webgpu/point-pair-relief-source.mjs; tools use an identity
re-export. Browser modules, native assembly/validation tools and test assembly
register the same implementation. Selected/unpruned transport graphs retain
their resource ABI, entries and ordinary/full output. This does not establish
native world-data/runtime parity: native still needs the shared packet owner.

engine/terrain/relief-source-capability.mjs owns strict logical v3/v4 parent1
admission. V3 preserves the previous single-point validator; v4 validates both
descriptors, fine602, exact payload length, finite elevation envelopes, links,
moat and combined bounds. Shared storage, appended summaries, padding and
unsupported schemas select full, never silently erase geometry. GPU allocation
padding remains outside this CPU logical packet.

selectReliefSourceCapability(packet,{pointPair:true}) is opt-in; its default
remains unchanged. rhi/webgpu.js retains that policy through overview startup,
preparation selection and stale-commit validation. Compatible v3/v4/v3 uses the
same source and ordinary deferred data transaction; both-eye bind groups and
histories publish atomically. Full-source absorption, rollback and cancellation
contracts remain. The new source is admitted by the existing bank manager,
not an extra rendering pass or per-packet shader generation.

## Local Route

The new app policy requires existing loopback/cohort/framePerf admission AND
reliefPointPair=1. Ordinary/public routes retain full source. Example:

https://localhost:4173/ground/relief-cohorts-runtime.html?scene=earth&framePerf=1&reliefSourceCohorts=1&reliefPointPair=1&cohortCameraQA=1&geoLat=23&geoLon=0.062&geoHeight=1000&geoSun=1

Use the visible east.075/actor.05 controls, same renderer owner. Expected packet
v3->v4->v3 with current source point-pair-v3-v4 throughout, no source upgrade
or newly requested compiler families on the transition. This live gate is OPEN.
Do not confuse initial source preparation with later packet publication.

## Verification

Focused66PASS includes shared selected/unpruned graph equality,64 selected
Naga modules plus128 source-level modules, strict packet admission, overview
startup and atomic no-upgrade v3/v4/v3 RHI tests. Full2733tests:2732PASS/0fail/
one opt-in GPU skip,88.90s. Shader assembly PASS; offline native Cargo check
PASS20.14s with existing warnings. Independent source review found no concrete
blocker; it did not execute GPU/runtime tests.

The promoted transform emits the EXACT previously compiled84511B Solar WGSL,
SHA c3eec339dc050a25a11ed012c46c4b433fb25d431ccaf2c59d935caec8b6512b.
No unchanged full-pipeline compile or prior synthetic numeric gate was repeated.
Actual live source publication, fine602/detailed packet GPU quality, continuous
flight, history/HDR, startup/cost, native and public acceptance remain separate.
No production default or deployment has changed at this source milestone.
