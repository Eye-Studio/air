# Global Relief Packet Preparation Cache

## Finding And Change

`engine/terrain/global-relief.mjs::decodeGlobalRelief` privately owns a copy
of decoded elevations. Nevertheless every `gpuPacket(radius)` rescanned the
entire grid for extrema and angular derivatives. Fine-window construction in
`engine/terrain/fine-relief.mjs` requests another parent packet, so residency
updates repeated this radius-independent work on the same overview owner.
This is preparation cost, not proof of a per-frame rescan or the Rocket 3 FPS cause.

The decoded owner now lazily retains four scalars: minimum, maximum, north
derivative and east derivative. All radius-dependent validation and Lipschitz
arithmetic remain per call. Each call still returns independent packet storage;
no cached mutable packet is exposed and no additional elevation copy is retained.
The first valid call uses the original scan and exact arithmetic order.
Rendering, terrain fidelity, GPU layouts and physics contacts are unchanged.
This shared world module is used by browser and native preparation paths.

## Evidence

`tests/global-relief-packet-cache.test.mjs` supplies an independent old-formula
oracle for four nonflat grids and varying radii, exact Uint32 comparisons,
invalid cold/warm inputs, input/output mutation and separate field ownership.
An instrumented arithmetic-call test verifies one lazy angular scan per field,
without relying on wall-clock thresholds. Eight tests pass.

`tools/global-relief-packet-cpu-profile.mjs` compares baseline
`b8dc75749753c84ab8282deddb6871f2e7e1c389` with the candidate on actual pinned
9,331,232-byte ETOPO input. Raw samples, complete executed source strings and
hashes are in `evidence/global-relief-packet-cpu-20261111.json`.
ABBAAB independent owners each run one first packet and twelve repeated packets.
Three radii are interleaved; all 78 packet SHA-256 values match their baseline.

| Repeated CPU Preparation | Median | P95 | Samples |
| --- | --- | --- | --- |
| Baseline | 8.6343 ms | 9.4949 ms | 36 |
| Cached bounds | 1.3252 ms | 2.1226 ms | 36 |

Decode, hashing, network, fine-field composition, GPU upload/render and browser
FPS are outside the measured region. First-call work remains and packet copying
is still necessary for ownership. No steady-state FPS or visual fix is claimed.
Browser automation is unavailable; existing user tabs remain untouched.

## Delivery

Implementation and focused checks are complete. Selected full suite: 3,616 total,
3,559 passed, 57 environment skips, zero failures, 58.146 seconds. Selected build
passed in 151.8 seconds. Runtime commit `99f5e4efb3e724181bb5ddb95df63e3dcd8c2a60`
is pushed to main. Deploy `42943578368` completed successfully. Independent
trusted HTTPS receipts confirm this exact clean revision at `airengine.tech`
and `192.168.2.80:4173`. Thirteen verified files were mirrored dependency-first,
HTML and build identity last, retaining old immutable files. Node used existing
Windows certificate trust through `--use-system-ca`, not a TLS bypass.
Receipts: `evidence/global-relief-packet-release-20261111/`; deploy status:
`evidence/global-relief-packet-deploy-20261111.json`. Compressed selected test/build
logs and their byte/hash manifest are adjacent. No deployment or Telegram test
was repeated. File delivery does not establish browser image or FPS acceptance.
