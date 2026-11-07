# Shader Bank Identity Audit

## Scope

Source audit on the current source branch, 2026-11-07. This is not a live
startup trace, GPU benchmark, proof of complete cache coverage, or a claim
that shader compilation is fast. No runtime code or settings changed.

## Executing Contracts

- `rhi/webgpu.js`, `prepareGlobalRelief`: validated packet updates with unchanged
  selected source capability use the data transaction directly. Full-capability
  banks do not need a new source variant for each incoming tile packet.
- `rhi/webgpu-pro-pipelines.js`, `bankKey`/`bankFor`: per-renderer banks are keyed
  by relief source capability and clear/cloud transport. Tile coordinates,
  imagery content revisions and relief publication generations are not keys.
  Fixed renderer options still affect generated source: packet capacity, world,
  water/transmission, line lights, cooperative atmosphere and specialization.
- `rhi/webgpu-pipeline-cache.js`, `getCompute`: device-local immutable pipeline
  identity includes exact WGSL, entry point, explicit bind-group descriptors and
  constants. Pending cached work is shared; rejected work is removed. Capacity
  is bounded, ready entries can be evicted, and admission beyond a cache full of
  pending builds is uncached. Do not promise permanent or disk persistence.
- `rhi/webgpu-device-session.js`, `acquire`/`release`: ordinary scene release can
  retain the device and immutable cache, after compiler/resource draining by
  its caller. Device loss, discard or a timing-feature request change retires
  that cache. A new device cannot reuse the old device's pipeline objects.
- `rhi/webgpu-pro-pipelines.js`, preparation and status methods: core startup,
  transmission demand, relief capability upgrades and cloud demand have
  separate ownership. Existing foreground admission prevents unrelated optional
  work from overtaking active-image preparation. See
  `docs/compiler-foreground-ownership-2026-11-02.md` before altering that policy.

## Evidence And Next Action

No geodata-revision cache-key defect was found in these paths. This does not
exclude excess structural bank requests, eviction, device replacement, or an
expensive individual driver compile. Those require actual startup evidence.

Reuse existing cache `snapshot(device)` counters (hits, misses, entries,
pending, retired) and session snapshots (device identity and acquisitions),
alongside relief/cloud demand status and the shader checklist. Distinguish a
new source/layout/constants identity from the same identity on a new device.
Record cold/warm settings and source revision. Do not add tile revisions to
pipeline keys or suppress a necessary capability upgrade to improve a counter.

Relevant non-GPU regression checks:

```text
node --test --test-concurrency=2 tests/webgpu-pipeline-cache.test.mjs tests/webgpu-device-session.test.mjs tests/pro-session-pipeline-cache.test.mjs tests/cloud-bank-rhi.test.mjs tests/overview-relief-banks.test.mjs
```

These use controlled devices/source contracts, not an ordinary browser driver.
Combined with the current-source and historical-candidate evidence checks,
the expanded focused run passed 65 tests, zero failures or skips.
Current retained-input source/compiler/GPU evidence is separately qualified in
`docs/current-specular-source-2026-11-07.md`; historical Solar timings must not
be substituted for the current published shader. Full game startup, image,
frame-time, native parity and original goal acceptance remain open.
