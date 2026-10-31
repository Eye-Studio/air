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
or newly requested compiler families on the transition. This live gate now
passes below; continuous flight and full visual quality remain separate.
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

## Actual Live Transition

Clean sourcee123e8047138f119939f9094d0376900bf9b9fe2 built121.9s/dirtyfalse.
Reused the existing HTTPS server and Chrome tab. Source point-pair-v3-v4,
renderer owner1 throughout. Waited for initially requested families before the
transition: RHI created74739.6ms, reflections ready291749.5ms. Startup is still
UNACCEPTABLY SLOW (~4.86min); cache uncontrolled, not a paired startup speedup.
Actual browser specularSolarLighting compiled55825ms, distinct from the earlier
headless31s pipeline. Do not infer identical profiles/backends/cache conditions.

Initial v3 fine602+point packet committed75353.6ms. East.075 packetv4 prepared
362204.0ms, committed362558.3ms:354.3ms, camera tile2881/1072 resident/active,
generation1. Return.05 v3 prepared444666.6ms, committed444824.2ms:157.6ms,
camera point inactive/generation2. All three packets retain fine offset2332816
and primary point descriptor2695220. The entire compiler log stayed byte-equal:
38messages/19initial compiles before, after east and after return. No new source
request/compile, current source unchanged, errors[] and real frames continued.
This removes the previously observed516.9s source upgrade for THIS transition;
the elapsed data-publication intervals are not tile-download latency or FPS.

Downward Sahara images inspected and retained locally; largely uniform views,
not a visual-quality or raw-HDR oracle. RAF medians~1s despite focus/visibility
flags, so no foreground FPS claim. Actual detailed packet publication is NOT
independent numeric fine602/v4 GPU equivalence. Whole-frame cost, continuous
flight/history/HDR, unsupported parent2 upgrades, native/public gates stay OPEN.

Retired461437.8ms, disposed461442.4ms (~4.6ms),426real/0generatedframes;
currentsource cleared, QA panel count0, existing tab left at MENU/no compiler.
Raw receipts and staged bundle hashes: docs/evidence/point-pair-relief-2026-10-31/
live-{initial,east,return,retired,stage}.json. Screenshots .air-agents/point-pair-live-*.png.
This live gate is COMPLETE: do not repeat unchanged. Defaults remain unchanged;
promotion requires representative image/performance acceptance, not this result
alone. Full original game/world/native/water/VR goal remains active.
