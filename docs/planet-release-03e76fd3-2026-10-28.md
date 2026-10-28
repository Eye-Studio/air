# Planet Query Release 03e76fd3

## Delivery

Deploy40668735083 TERMINATED SUCCESS: build122749811021, deploy122788863149;
world-data-check122749813602 skipped as expected. Exact trusted public HTTPS
revision03e76fd3a7eb6205f7f606ee40c4d10f37e37674, landing/game HTML, bundles and
declared UI assets verify. Served builtAt11:27:55.483Z/appc958a5209b/module
bf59c42c69. Actual verifier JSON: docs/evidence/planet-release-03e76fd3-2026-10-28/.
This is delivered local-field selection/status ownership, NOT the later385
per-step16/9 optimization. Public GPU/image/FPS are separate acceptance gates.

## Why The Build Took 87 Minutes

Completed job10:01:00Z ->11:28:40Z. Actual completed BuildKit log shows fresh
data preparation, not a shader compiler hang or an inferred registry outage:
ETOPO438.5s, BMNG2704.8s, pyramid2291.4s, WorldCover128.3s. BMNG/pyramid are the
sequential critical path (~83minutes), while other preparation overlaps.
No cancellation/rerun/new runtime push or manual Telegram tests were sent.

Immediate predecessor b701 used node:22-bookworm digest63538dfe... and Rust
48b7f435..., while03resolved the SAME floating tags to78bc820a... and
e9da6f6c.... Those actual identities come from both completed job logs, not
registry assumptions. Dockerfile/package/preparation scripts did not change
between b701 and03. Node base identity is an input to node-deps and all four
expensive geographic stages; changed identity invalidated their old cache keys.
Full extracted identities and completed stage timings are in cold-stage-evidence.json.
Raw logs remain ignored in .air-agents, not copied wholesale into skills.

## Successor Reproducibility Guard

Dockerfile and Dockerfile.world-data now pin all external bases to the exact
digests used by this successful03build: Node, Rust, Nginx and slim Node. Internal
stage references are unchanged. This prevents upstream tag movement from
silently changing data-build inputs. It is NOT a registry-cache exporter or a
guarantee against local Docker cache eviction. Verify actual next CACHED lines.
All four exact digests were also checked through the public Docker Registry:
OCI multi-platform indexes include Linux amd64 AND arm64, not amd64-only pins.

Security/runtime base refreshes must be intentional reviewed dependency updates
with current vendor fixes and acceptance checks, not permanently frozen images.
This change preserves the currently executed bases; it neither upgrades outdated
runtime versions nor claims a security audit. Nine focused container/notification/
data-import tests PASS. Digest syntax test permits future intentional updates.

The accepted next runtime38528832 has real ordinary16/9 image evidence and
independent review: docs/planet-step-domains-2026-10-28.md. It can now be promoted
with the reproducibility guard and separate future build/push steps. Its own
terminal CI, expensive-stage reuse and exact public bytes still need verification.
