# Local Empty-Ceiling Skip: Not Admitted

## Decision

The QA-only local empty-domain candidate does not improve the measured component.
Do not activate it, deploy it, or repeat it with different margins. The full game
performance goal remains open. No ordinary shader factory or setting changed.

RTX 3060 Ti, original Earth217 capture, 788x559, same executable and five-stage
schedule. Each arm has 20 checked draws, 16 reheats per draw, restored inputs
after reheat, and the first four checked draws excluded from statistics:

| Arm | Median GPU ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Original before | 19.956064 | 21.088896 |
| Empty-domain candidate | 19.914992 | 20.804512 |
| Original after | 19.459312 | 20.336896 |

Candidate gain is 0.206% against the first control and a 2.342% regression against
the second. It fails the existing 5% gain gate against both controls. No DX12
cost sweep follows this failure. No clock, driver, security or counter setting
was changed. Browser Use was unavailable; no browser image/FPS claim is made.

All 60 native outputs have SHA-256
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite halfwords and the original 460 browser halfword differences
(maximum 0.087890625). Every replay exits 1 under the unchanged strict browser
comparison. Native retained-frame identity is not portable quality acceptance.

## Method And Safety Limits

`tools/relief-empty-domain.mjs` admits only the exact retained Expand, Lighting
and SolarLighting source hashes. It changes both local helper copies and their
root consumer atomically. Prepare, Compose, resource payload, ABI, bindings,
budgets, patches, normals and source height data remain unchanged.

After the whole-rectangle blend exclusion, reuse the already gathered 4x4
height maximum. For version 3's actor descriptor, bounded Earth-scale inputs
and outward radial motion, a negative helper tag carries altitude clearance
above that maximum. The original directional derivative bound is unchanged.
Negative tags must bypass the root's spatial-bound projection. A proposed
domain skip must also stay outside the canonical root tolerance at its endpoint.
An endpoint failing that check retries from unchanged state at factor 1, even
when overrelaxation is disabled; retry mode cannot take another empty skip.

This is not a numerical certificate. Existing geometric reach does not itself
prove rounded coordinate containment or unit blend weight throughout every
evaluated segment. The 0.25 m clearance and direction margins are experimental.
Independent review supplied a selected F32 counterexample where rounded radial
altitude decreases by 0.000244140625 m along an outward ray. That does not alone
violate the clearance margin, but disproves strict rounded monotonicity as the
proof. Same-sign endpoints cannot detect two crossings. These gates remain open
independently of the failed cost gate.

This differs from closed `059b5bee`: no signed-derivative bracket refiner and no
additional field query. It still does not solve dominant miss work cheaply.

## Actual Consumption

`tools/relief-empty-domain-counts.mjs` separately instruments only dry Expand.
Diagnostic Compose publishes helper admissions, skip attempts, accepted skips
that enlarge the canonical step, and rejected attempts. It is NOT the timed or
ordinary-color candidate. Two readbacks are identical:

| Counter | Total |
| --- | ---: |
| Helper admissions | 114336 |
| Skip attempts | 114332 |
| Accepted enlarged steps | 13855 |
| Rejected attempts | 0 |
| Accepted steps identical to canonical step | 100477 |

14823 pixels have nonzero counters. Maximum enlarged steps per pixel is 1;
maximum admissions/attempts is 352. Thus 87.882% of accepted skips do not enlarge
the step at all. The local-domain ceiling remains important; admission count
must not be presented as removed field evaluations or a speedup estimate.

Two unused stored floats carry pairs of bounded 11-bit counts. Packed values
are exactly representable F32; output channels up to 1025 are exact RGBA16F.
Compose masks the second pair when the first is zero because inactive records
retain ordinary atmosphere distance. An initial diagnostic omitted this mask
and failed counter validation; it is not evidence. The final analyzer validates
extent, integer/range and admission/attempt/enlargement/rejection relationships.

Next work should use larger conservative source domains from the immutable
height hierarchy, with complete composed-field/world-support bounds and explicit
GPU ownership. Do not lower terrain detail or root budgets to manufacture a win.

## Reproduction And Provenance

```powershell
node tools/relief-empty-domain.mjs SOURCE.airspc NEW.airspc
node tools/relief-empty-domain-counts.mjs SOURCE.airspc COUNTS.airspc
# Replay commands retain the default strict comparison and expected exit 1.
$env:AIR_REPLAY_REPEATS='20'
$env:AIR_REPLAY_REHEAT='16'
specular-replay.exe NEW.airspc vulkan
```

Original capture SHA:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Uninstrumented candidate SHA:
`cc83256de2cf4a803468a3e3dbbbbe66808b7b2ee50f1a10c4c2c09f50ebf543`.
Final counter capture SHA:
`cea1de92ce6b907a3d683830ba062ed6a5192e91c8eabb0ad2733bd4c212c289`.
Counter output SHA:
`d6158604d99a618b118c49c03ffe03be818f4f944ab6d3009349c70815a48808`.
Replay EXE SHA:
`264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`.

Local raw cost logs `.relief-empty-domain-vulkan-{before,candidate,after}-20261106.log`
have SHA-256 respectively `9bb60cdf8a4b9212300d56faa85168304d44d8b9a103cea90b62bb3a54438649`,
`c175223ebff485a31d158e4a0207cc64bdf03d5e9a37f3c7a32db7d3f02919b3`,
`dd71957cdd92110ccc435fbbd05b2b6df512b8a6af45b8e1a51aa16be93fd09c`.
Final counter readbacks live in
`.air-agents/relief-empty-enlargement-counts-217-20261106/`; large captures/logs
are local QA artifacts, not shipped game assets. All five uninstrumented modules
passed actual Naga validation before GPU execution. Compile walls are not FPS.

The targeted suites `relief-empty-domain`, `specular-relief-nearest`,
`specular-visible-relief-normal` and `specular-terrain-ownership` pass 45/45,
zero skips on this host (`node --test tests/NAME.test.mjs`). The new suite
includes the independent reviewer's source/F32 regression tests and coordinator
counter tests. On hosts without the retained capture, actual-capture cases
explicitly skip; set `AIR_EMPTY_DOMAIN_CAPTURE` to supply it. Math/analyzer tests
do not require it. The shared framing refactor initially changed an old error
string; its regression test caught this, and the Expand API's original
validation message is preserved.
