# Regional Primary And Reflection Frame

## Executed Coverage

`tools/regional-reflection-frame-gpu.mjs` executes current shared runtime sources
for primary visibility, ordinary five-stage Direct, dry five-stage Specular and
atmosphere. It uses the real seeded Earth/house/sphere geometry and actual
ETOPO parent-v1 plus primary602 fine payload. Viewport256x192, static camera,
hard shadows, reflected shading ON, blur0 and GI OFF. No authored geometry is
replaced with a test proxy. Material textures are placeholders; no actor, Glass,
Glossy, postprocessing or presentation is included.

Two cases execute with otherwise identical inputs: resident terrain present,
and binding16 entirely zero so that reflected ground must come from the global
fine field rather than the resident mesh. Both full and `regional-v1` execute
three alternated frames per case. All four Gbuffers, Direct HDR, Specular HDR
and atmospheric HDR match byte-for-byte:84 complete buffer comparisons.

Owned child2524/session74922 completed exit0 in431.840s, no deadline expiry,
GPU validation/errors0. NVIDIA RTX3060Ti/D3D12. User Chrome/GROUND tabs remained
untouched. All GPU resources/transport owners are retired by the child.

Independent reviewer Hooke found that the old fixture disabled reflections and
reflected shading. This probe explicitly sets frame15=1,17=0,18=1,63=0 and requires
positive work, not merely matching passthrough images. Agent CLOSED; no paid
Cursor retry while its provider circuit breaker remains closed.

## Actual Reflection Witnesses

Generated compact layout is384B/pixel. The independent decoder
`tools/helpers/regional-reflection-witnesses.mjs` derives member offsets from
the captured manifest, checks finite normalized reflected rays and positive
mix/fade, and projects actual reflected hit positions into fine support.

| Case | Real Sphere Pixels / Active Reflections | Opaque Hits | Sky Misses | Ground In Fine Support |
| --- | ---: | ---: | ---: | ---: |
| Resident | 3342 | 2688 | 654 | 914 |
| Relief only | 3342 | 2679 | 663 | 933 |

Both variants produce the same counts. The933 unmasked ground hits lie inside
the regional fine support. The prior independent169-sample proof establishes
that this same source retains real fine heights rather than a coarse fallback.

Reflection OFF changes9986 RGB channels in each case. Independently omitting
Expand, Lighting, SolarLighting or Compose rejects the relevant RGB result;
poisoned scratch/output cannot look like a successful complete graph. Local and
Solar omission controls both differ, so sky-only/pass-through cannot qualify the
reflected-hit lighting. Tile128 reuse is also executed and asserted identical
to the full-view256 owner; separate tiled raw buffers were not retained, so this
part is an executed assertion, not independently replayable tiled readbacks.

## Compile And Frame Costs

Same-session observed pipeline compilation, seconds:

| Module | Full | Regional |
| --- | ---: | ---: |
| Primary | 11.386 | 2.296 |
| Atmosphere | 15.787 | 2.541 |
| Direct Prepare | 43.931 | 2.738 |
| Direct Lighting | 27.684 | 2.763 |
| Direct Solar Visibility | 18.153 | 1.824 |
| Direct Solar Lighting | 7.003 | .755 |
| Specular Expand | 19.159 | 2.121 |
| Specular Lighting | 29.312 | 4.232 |
| Specular Solar Lighting | 192.707 | 10.856 |

Full total365.308s, regional new-module total30.128s. Three identical tiny modules
reuse already-created pipelines in this process; that is NOT persistent browser
shader-cache proof. These observations do not guarantee cold timing on another
driver, nor the requested approximately-one-second compile for every module.
The10.856s module remains a startup limitation.

GPU median for the measured primary+Direct+Specular+atmosphere command sequence:
resident29.164->29.295ms; relief-only10.027->8.913ms. Only three samples, other
Chrome work and low GPU clock may influence them. Resident is not an improvement.
No steady-state, whole-game100FPS, native-window, Metal or isolated-hardware
performance acceptance follows. Atmospheric cached-field reuse was unit-tested
previously but the field owner is not part of this probe.

## Reproduction And Evidence

Run the bounded tool only for a changed source/fixture or a justified new gate;
do not repeat the expensive successful full Solar compile unchanged.

```text
node tools/regional-reflection-frame-gpu.mjs <absolute-dawn-module> <fresh-owned-folder>
node tools/pack-regional-reflection-frame-evidence.mjs <owned-folder> <fresh-archive-folder>
node --test tests/regional-reflection-witnesses.test.mjs tests/regional-reflection-frame-evidence.test.mjs
```

The packer authenticates terminal ownership, captured sources/manifests against
current generation, all inputs/frames/timestamps, finite outputs, recomputed
real-work/geographic witnesses and RGB omission controls. It uses content-addressed
deduplication. Artifact `docs/evidence/regional-reflection-frame-20261110/qualification.zip`:
14587444B, SHA256 `3546ffdb4d0e6be137be24fcaa651de920e47a7456b70ead4bda58e44e22446f`.
Previews are CPU Reinhard/gamma2.2 exports of real HDR, not browser screenshots
or optical-camera presentation. Regional preview was inspected: coherent house
and reflective sphere edges, no empty/NaN frame. Full/regional HDR is exact.

Focused helper/evidence/schema/runtime-source suite15PASS, including the actual
Naga source matrix. No production renderer/native source changed in this turn;
the prior full6596/6558PASS/38skip and Cargo check are baseline evidence, not a
new full-suite run. No production build/deploy or browser action occurred.

## Next Acceptance

Primary/Direct/Specular/atmosphere GPU qualification is no longer the missing
gate for this exact regional source/fixture. Do not keep rerunning it. Prepare
the minimal selected-main integration and native regional profile export;
recheck source/data compatibility on those actual selected sources, then ordinary
startup/image/frame-time and delivery. Glass/Glossy/actor/post effects, real
material textures, full gameplay and cross-platform acceptance remain open.
Public/local runtime remains5d7cdb86d. Full original goal stays ACTIVE.
