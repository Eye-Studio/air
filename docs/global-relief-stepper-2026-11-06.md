# Source-Derived Relief Stepper

## Scope

QA foundation only. `tools/global-relief-stepper.mjs` extracts initialization
and one iteration from the current canonical `intersectGlobalReliefDistance`
in `shaders/webgpu/global-relief.js`. It does not introduce another maintained
terrain formula, a persistent GPU queue, or a production renderer registration.
The sequential driver still completes each ray before returning.

Persistent fields include interval, direction, sample, residual, retry state
and iteration budget. Conservative retries consume the canonical iteration.
The 192/1024 budgets, tolerance and physical arithmetic are unchanged. A final
retirement call performs no field query. Unsupported source structure fails
closed. Original shader source remains an exact prefix before call redirection.
Actual caller redirection masks nested comments, preserves offsets, supports
whitespace before parentheses and rejects comment-only callers.

`tools/specular-stepper-capture.mjs` changes only actual root callers and adds
helpers to retained AIRSPC stage sources. It requires real Expand/Solar callers,
384-byte dry records, grouped five-stage transport and no validation errors.
Payload and other metadata remain unchanged. `--omit-root` is an intentionally
incorrect negative control replacing only the generated driver with a miss.

## Verification

Run from repository root:

```powershell
$env:AIR_WGSL_VALIDATOR='C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe'
node --test tests/global-relief-stepper.test.mjs
node tools/specular-stepper-capture.mjs SOURCE.airspc NEW.airspc
```

17/17 tests passed, including actual Naga full/single/fused source checks,
budget/query-count control-flow cases, malformed-source rejection, immutable
capture payload, caller token boundaries and explicit negative-control options.
Selected control-flow cases use JS doubles, not a universal F32 root oracle.

Retained original: `C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc`,
SHA-256 `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
788x559, five stages, 12 tiles. Final transform reproduces measured v2 SHA
`8f0b20b2bd099f5baae2135df6516b6febef0d7c2013b0043fe2d65465cd988a`.
All five transformed modules passed Naga. An earlier driver without a trailing
return failed Naga before GPU execution; that artifact is not accepted evidence.

Unchanged replay EXE SHA-256:
`c0310410e8071bb9a898e1969bf78c157ba7a54e9cc4706dd65712b80db0a6af`.
`AIR_REPLAY_REPEATS=2`, `AIR_REPLAY_REHEAT=0`, no stage profiler or markers.
Vulkan and SDK DXC/DX12 each produced two finite complete outputs identical
to their own canonical native baseline:

| Backend | Output SHA-256 | Original browser differences |
| --- | --- | --- |
| Vulkan | `6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39` | 460 halfwords, max 0.087890625 |
| DX12/DXC | `e3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340` | 323 halfwords, max 0.0009765625 |

Both children exit 1 because the original browser mismatch is still enforced.
No tolerance was silently applied and cross-backend bit identity is not claimed.
Raw local logs: `.relief-stepper-vulkan-20261106.log` and
`.relief-stepper-dx12-20261106.log` (untracked, not portable receipts).

Negative capture SHA `45358576966f271dc126b52a2c9b708d001a2a9d615f29df4343242f10ce93b3`
produced two finite Vulkan outputs SHA
`3231326afcebc5934d9d9deee3eadfad5f5ee1b13796c1bfa4990293eca11827`,
529 browser halfword differences/max 0.135498046875. This detects actual root
participation, not merely unused helper compilation. Child exit 1 expected.
Local log `.relief-stepper-omit-20261106.log`.

## Open Gates

No browser visual/FPS acceptance, persistent scheduling, whole-pass cost gate,
or compilation-speed improvement. Two replay draws are correctness smokes,
not warmed A/B/A measurements. Next scheduling work must preserve actual
caller intervals, terrain masks and other intersections, then pass full image
and whole-pass cost gates before any renderer activation. Do not repeat the
previously rejected dense body-query fission unchanged.
