# Owned Character Shadow Refit Cache

## Implementation And Invariants

engine/character/shadow-refit-cache.mjs wraps the character layer's owned CPU
BVH packet. engine/character/index.js uses it only in buildShadowBvh. The public
createCharacterShadowBvh.refit algorithm and GPU refit route are unchanged.
No simplified primitives, decimation, shadow cutoff or shader change.

A hit requires identical Uint32 views of all Float32 model/position/UV inputs,
including signed zero. Check model first, so ordinary movement avoids scanning
all vertices before a known miss. Snapshot by value, never by array identity.
Any input change refits the same complete triangle set and refreshes snapshots.
Clear trust before refit: errors cannot preserve a valid-cache assumption.
Output-aliased inputs, shared buffers and generic matrices bypass caching and
retain original validation/read-write behavior.

IMPORTANT: the wrapper owns refit and treats returned packet.data as READ ONLY.
Calling packet.refit independently or modifying its data behind the wrapper is
outside this cache contract. Production consumers only upload/read that packet;
GPU plan creation reads topology. Do not use this wrapper around a packet with
independent writers without explicit invalidation. Cache state is separate from
presented-motion history, per-eye history and previous positions.

Current authored asset needs1313884additional snapshot bytes; packet itself is
12134368bytes/94800triangles. Only reuse prior snapshot storage after successful
refits. This does NOT eliminate per-frame GPU uploads, skinning or animation.

## Verification

- New6tests pass: clone buffers, same-buffer pose/UV/model/origin mutations,
  signed zero, failure recovery, invalid shapes, generic matrix, output-aliased
  UV and shared inputs. Full94800-triangle output matches independent ordinary
  BVH byte-for-byte across repeated and changed poses. Public BVH tests also pass.
- Clean full1100tests/1099PASS/1skip; buildPASS4.2s. Logs:
  .air-agents/shadow-cache-clean-tests-20261017-v2.log and
  shadow-cache-clean-build-20261017.log.
- Reproducible node tools/profile-character-shadow-cache.mjs uses separate
  ordinary/cached packets (required ownership!),10warmups+120samples/case,ABBA.
  v2profile: unchanged ordinary4.38..4.77ms vs cached0.20..0.37ms; changed-model
  ordinary4.38..4.45ms vs cached4.45..4.49ms. Node CPU microbenchmark, NOT FPS.
  Snapshot1.31MB is explicit additional memory. v1profile is invalid evidence:
  baseline and cache shared one mutable packet; retain it only as a negative.
- Frozen mixedv14 treeba6c7d7671523ac75581f32a753ae7be0527d1c5:
  full1085PASS/19FAIL. Source exported before adding the shared-buffer assertions;
  runtime code is identical, but original manifest's test-file source pin is
  now stale. Do not claim a current all-pins replay. Current clean focused/full
  tests include those extra assertions. Build fresh manifest on next integration.
- Actual browser in existing tab1570323004, same trustedHTTPS4198 and lab-back/
  framePerf1 QA. Source v14, fresh offline WASM6.99s/Jolt package, no GPU errors.
  Archive .air-agents/shadow-refit-cache-browser-20261017/ contains PNG/DOM/log.
  Image inspected: same opaque suit/blackvisor/sphere reflection framing; not
  pixel-exact image A/B or full real animated-shadow acceptance.
- Browser stationary samples n63:CPU shadowBVH median0.50ms, packet1.10ms,
  CPU total15.20ms. Previousv13 n120 had BVH8.55ms/packet9.10ms/CPU25.25ms.
  Sequential observations, NOT controlled overall-FPS A/B. RAF still~1005ms;
  GPU median~76ms under downclocked conditions. No100FPS/M4/native timing claim.
  Screenshot SHA256D1CFC6BAF3DF398538245E4C60614AAD26540FC7558CC670314F2C55E51F4EF0.

Cursor021f59e0 read-only review timed out61.88s without final report. No review
acceptance or automatic retry. Coordinator reviewed ownership and corrected
benchmark/test oracle setup rather than weakening byte assertions.

## Remaining Gates

Frozen QA pose gets reuse; ordinary breathing/running usually changes vertices
and must refit. No animated-gameplay saving claimed. Native refit is unchanged.
Need normal foreground scheduling/high clocks, moving/turning/rebased browser
checks, memory/GC and whole CPU/GPU budgets before broader performance claims.
Shared-source integration still has19failures and is not a website deployment.

HTTPS QA server now owned execsession65778 servingv14. Old43199 was explicitly
stopped after checking its listener's command line; it is terminal. Keep current
tab/server for pending foreground check; do not open duplicate tabs.
