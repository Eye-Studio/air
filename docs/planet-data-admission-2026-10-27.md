# Planet Data Preparation Admission

## Progress And Implementation

Previous goal turn was PROGRESS: generic geographic requests executed in the
ordinary planetary material outside the fixture catalog; local evidence and
source were committed/pushed. The full engine/game goal remains ACTIVE.

`tools/world-detail-admission.mjs` adds a single-writer permanent-volume policy
before the store's isolated cooker starts. Defaults:8GiB total root storage,
320MiB preparation headroom,512MiB additional filesystem free space,12starts
per sliding hour. All source ranges, outputs and unknown files count; no data
is evicted. Each allowed start is persisted BEFORE cooking, including failed
attempts, so a service restart does not reset admission. Clock rollback keeps
future claims. Malformed/oversized ledgers, symlinks, unexpected filesystem
entries and scans beyond100000entries fail closed.

The320MiB allowance is conservative for the current cooker only: at most four
degree sources, two years,32MiB transfer/persistence per source, plus bounded
PNG/receipt/manifest overhead. Recalculate it if source/format budgets change.
This is a service-level preflight, NOT an OS quota against external writers or
multiple services. Deployment MUST own one volume with one writer; parallel
store instances on the same volume are unsupported. Hard filesystem quota and
disk monitoring are still advisable. No public deployment acceptance implied.

`tools/world-detail-store.mjs` calls admission under its existing one-cook queue.
Refused work never reaches the cooker; existing SHA-verified assets do not
consume admission and remain readable when new work is denied. Per-key failures
are still retained until bounded state eviction: automatic deferred retry/UI
admission explanations remain open, not a completed global streaming policy.
`tools/static-server.mjs` supports operator settings
`AIR_WORLD_DETAIL_MAX_GIB` and `AIR_WORLD_DETAIL_PREPARATIONS_PER_HOUR` with
validated values. Do not silently disable limits or delete source data to pass.

## Complete File Publication

`tools/immutable-asset.mjs` writes a unique same-directory temporary file,
closes it, and publishes via no-replacement hard link. Existing identical bytes
are accepted; foreign/truncated permanent files are preserved and rejected.
Only this invocation's temporary name is unlinked. COG ranges, PNGs and tile
receipts use it, so process cancellation cannot publish an in-progress output
under the permanent filename. A killed writer may leave an orphan temporary
file, which counts against storage and is not automatically deleted. This is
not a power-loss/fsync guarantee. The volume must support hard links; failure
is explicit, not a fallback to an unsafe overwrite. Source manifests already
use same-directory rename for mutable publication.

Docker detailed-data stage now copies the helper, and CI path triggers include
it and world-detail host modules. No unrelated shader or native code changed.

## Executed Evidence

Codex Socrates01a17c0f added only independent admission tests; reviewed/closed.
41tests passed: concurrent rate claims, persistence after recreation, exact
expiry boundary, nested permanent/unknown disk bytes, free-space refusal,
invalid ledgers/options and symlink refusal. It did not exercise100000entries
or crash-time atomicity. Coordinator added publication concurrency/foreign-file
tests and store denial/warm-data controls. Focused62PASS before the last two
store controls; final full Node1841PASS/15skip/1856total34.921s.

Existing HTTPS listener33024 replaced ONCE by25396, same4173/0.0.0.0/TLS and
permanent on-demand-v2 root. Actual new Moscow55.75/37.62 demand under default
admission completed3.079s: imagery/12/4952/779,473961B,
SHA256bee62962e8c95806f4bd4f6ca7895b424813526c8b5552d4b19072fc6b8ad1fc.
Actual metadata/PNG200 and exact bytes/SHA verified with system CA trust.
Ledger has one start; subsequent warm Moscow+Tokyo reads left it byte-identical.
Server stderr empty. Frontend dist remains cleand5ebab5; no unnecessary bundle
rebuild/GPU compile, browser reload, extra tab or native restart was performed.

Docker daemon is unavailable (dockerDesktopLinuxEngine pipe missing); container
build was NOT executed. Public data-service container/proxy/persistent-volume
integration, multi-user capacity/admission response UX, finer shared DEM/native,
whole-planet quality and foreground FPS remain OPEN. Do not mark the objective
complete from these host-resource checks.
