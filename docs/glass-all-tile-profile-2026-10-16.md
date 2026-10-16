# Whole Glass Stage Attribution

## Implementation

Opt-in `AIR_PROFILE_GLASS_ALL_TILES=1` uses the pinned wgpu24
`QUERY_SET_MAX_QUERIES` (4096, verified in installed wgpu-types24.0.0 source).
Ordinary smoke keeps256 queries; ordinary gameplay has no timer. First-tile
and all-tile modes are mutually exclusive. Allocation, encode admission and
readback decoding all use the SAME chosen capacity. Overflow rejects explicitly,
never silently clips.5timer tests include160stage scopes beyond old capacity,
duplicate-label summation and integer/buffer capacity rejection.

`native/src/gfx/pro.rs::profile_glass_all_tiles` iterates tiles then all four
stages. The common `profile_glass_tile` also serves the existing first-tile
mode. It reuses original dispatch, read-only groups, dynamic tile offsets and
stage depth table. No stage-major reordering or scratch lifetime change. Each
stage gets a separate measured compute pass; timestamp/pass overhead is real
and included, so this is DIAGNOSTIC attribution, not normal gameplay FPS.
Repeated stage labels are summed per frame by the decoder BEFORE distributions.
Do not infer a total's median by adding individual medians.

```powershell
$env:AIR_PROFILE_GLASS_ALL_TILES='1'
try {
  native/target/debug/gl-native.exe --scene-smoke orbit --smoke-output .air-agents/fresh-glass-all-tiles
} finally { Remove-Item Env:AIR_PROFILE_GLASS_ALL_TILES }
```

Use a fresh output directory, preserve any caller environment, and ensure the
first-tile flag is absent. Default-Jolt native application and diagnostic host
sources remain PRIMARY WIP, not included in the scoped shared-browser feature
branch. This command is local-primary reproduction, not clean-branch parity.

## Actual Measurement

RTX3060Ti Vulkan617.42, hidden1280x720/window render640x360,120warmup/120measured,
blocking timestamp readback, coverage AA off, all requested optics retained.
15tiles at128x128 maximum,60glass stage intervals/frame. Smoke passed existing
finite/environment/character/physics gates; each stage distribution has120values.

| Interval | Median ms |
| --- | ---: |
| Whole encoder | 33.540096 |
| All glass Prepare | 4.530176 |
| All glass Expand | 15.604736 |
| All glass Lighting | 2.428928 |
| All glass Compose | 2.445312 |
| Direct | 1.615872 |
| Glossy | 3.026944 |

Expand is now a measured optimization target; the earlier FIRST TILE result
could not establish whole-family attribution. Next candidate: independent leg
lanes, with explicit manifest/host dispatch depth and disjoint parent ownership
proof. Do not remove water/atmosphere or re-promote the previously rejected
indexed-parent writer merely because compose benefited from indexed loads.

Against prior ordinary smoke, Direct records exact; scene604halfwords differ
(maxraw1), post685(maxraw95), PNG differs. No identity, cause, new tolerance or
speedup claim.33.54ms still FAILS10ms target and is not normal/M4/browser FPS.
Final smoke EXE SHA2567CA0C85AF4B87DB6F2A467C9E707396EDECA5507A1B56F0848A54C9E96D24AFA.

## Verification And Limits

Default-Jolt build15.71s; full existing unit executable184PASS/5ignored/0fail/
0filtered23.77s. The initial combined runner flags were invalid; corrected
`-NativeTestFilter gfx::gpu_timer::tests` ran5actual timer tests, not zero.
Cursor412f5fe5 source review completed exit0/one final/no changes; no findings
for the scoped profiler. Reviewer could not hash files, so coordinator compared
all3snapshot SHA256s to actual primary files: EXACT. Not independent GPU proof.

Sources: native/src/gfx/gpu_timer.rs SHA27310F42238A4BA40AB4CB5AAB5CC552C6CD7B877F9513265E7FA92D01C7D9B3;
pro.rs SHA A246DA05C7216BD6F191E46CD80B9C6F7E432C37A7A1D43A9DA0AF2FE957D8DE;
scene_smoke.rs SHA CA539D23950D5A8437BF7F3AC819817639AE24CF48ADDC7B308200B02957CDA4.
Evidence `.air-agents/orbit-glass-all-tiles-20261016/` and logs prefixed
`glass-all-tiles-{native-build,timer-tests-final,native-full-tests}-20261016`.
No shader changes, visible app restart or website deployment in this milestone.
Full native source publication, platform parity, optics and full goal gates stay open.
