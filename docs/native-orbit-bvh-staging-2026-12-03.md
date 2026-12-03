# Orbit full BVH staging experiment

The isolated Cursor QA test `packed_shadow_legacy_full_staging_pool_ab`
compared the same 12,134,368-byte baked-v5 full CPU BVH packet using
`queue.write_buffer` or a bounded reusable `MAP_WRITE | COPY_SRC` pool.
No scatter shader or gameplay changes. The test read back and checked every
frame byte-for-byte, alternating two poses. All three runs passed.

| Backend | Write enqueue (ms) | Staging fill (ms) | Staging record incl. fill (ms) | Staging submit (ms) | Staging GPU copy (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| RTX 3060 Ti Vulkan | 1.5109 | 1.4826 | 1.5400 | 0.2052 | 2.4494 |
| RTX 3060 Ti DX12 | 1.6760 | 1.4801 | 1.5444 | 0.2303 | 2.1231 |
| Android x86_64 Goldfish GFXStream, same host | 43.1864 | 43.1083 | 43.3969 | 0.5391 | 6.0713 |

These are component medians, not frame timings. Baseline submit and GPU copy
were not isolated. Each run saw 542 staging uploads, one allocated slot and
zero missed slots. Per-frame synchronous readback prevents this from proving
pool sizing under gameplay backlog. The Android emulator is not a phone.

Do not promote this full-payload variant: on GFXStream the staging fill alone
cost about as much as the original enqueue. Next candidates should reduce the
bytes regenerated or copied, not just substitute another staging API. Preserve
the exact shadow packet/ray contract; the previously rejected scatter gameplay
owner is not a fallback. No defaults or deployment changed.
