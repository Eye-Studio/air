# Point Statistics Memo: Full-Frame Rejection

The isolated invocation-local memo is REJECTED for runtime promotion. Do not
repeat this unchanged candidate or weaken the predeclared cost gates.

## Executed Scope

Source HEAD 733d990ea; owned D3D12 child 8484 completed with exit 0 in
577516.2737 ms, without deadline expiry or GPU errors. The seven-flag protocol
in `point-statistics-memo-rhi-protocol-2026-11-15.md` switched only
`atmosphereMain` in the same RHI/resources. No atmosphere budget or old parent
transform was active. Internal width was 512 pixels.

All 12 view/Sun states completed ABBAAB, eight warm and 32 steady frames per
cohort, including phase-matched first-frame replay. All 144 displayed-image
and 144 raw HDR comparisons were exact. Execution success is not cost success.

## Cost

Pooled whole-frame GPU medians, canonical -> memo, in milliseconds:

| State | Canonical | Memo |
| --- | ---: | ---: |
| Ground | 6.684672 | 6.946816 |
| Horizon | 11.599872 | 11.730944 |
| Sun 0 ground | 351.600640 | 357.761024 |
| Sun 0 horizon | 214.564864 | 234.160128 |

The verifier returns `accepted:false`, `allStatesAccepted:false`, and
`horizonMaterialGain:false`. Sun 0 horizon regresses by about 9.13%; multiple
other material states fail gain or regression gates. Image correctness does
not justify enabling this cache.

Canonical Sun 0 ground atmosphere alone takes 348.454912 ms, versus primary
0.655360 ms and Direct 0.458752 ms. At Sun 0 horizon atmosphere is 173.408256 ms.
This reproduces a severe current-source atmospheric cost with resident terrain
and imagery in a frozen fixture, not network streaming. It does not establish
ordinary browser FPS, the user's exact state, or register/occupancy causality.

## Reproduction

Archive: `evidence/point-statistics-memo-full-rhi-20261115/capture.json.gz`,
17907565 bytes, SHA-256
`f991a40fb16e569b97c850fa59c205353352891152869adff74ce499616e716f`.
Manifest retains 522 files / 102 unique blobs and the derived rejection.

`node --test tests/point-statistics-memo-full-rhi-evidence.test.mjs` replays
the archive and checks missing-counter, old-budget, and raw-HDR corruption
negative controls. The archive helper accepts `--point-stats-memo` explicitly;
legacy modes remain separate. No application/native defaults were changed.

Next work must address the measured atmospheric horizon visibility cost, not
rerun this memo or claim production performance recovery. Browser startup,
native parity, and the original goal gates remain open.
