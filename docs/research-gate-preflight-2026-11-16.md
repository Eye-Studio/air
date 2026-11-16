# Closed-gate discovery before research

Two recent investigations encountered missing detailed reports despite retained
closed-decision ledger entries: Glass solar splitting and native persistence.
Both reports are now restored from their historical Git objects with explicit
historical headers. Neither experiment was rerun during recovery.

`node tools/research-gate-preflight.mjs native cache` (or `glass solar`) searches
the retained four-column decision ledger using all supplied terms. It returns
the original evidence, decision, reference and exact line number, with at most
12rows and an explicit total/truncation flag. It does not change the ledger,
execute a candidate, classify current acceptance or establish novelty on no-hit.
Three tests check both real rejections, immutable bounded output and invalid
queries. The canonical agent workflow requires this once per new candidate,
not an unchanged repeated invocation each continuation.

The native cache preflight also compiled the existing offline probe successfully
in53.05s (existing vendor/library warnings). No GPU invocation or application
restart followed: recovered NVIDIA evidence already showed application cache
load148.253ms versus uncached-but-driver-warm133.615ms, no demonstrated extra
benefit. wgpu24's opaque application cache is Vulkan-only; its unsafe input
requires trusted locally generated get_data output. Checksums do not authenticate
foreign blobs. No DX12/Metal/WebGPU cache support or host integration was added.

This is a cost-control and knowledge-preservation change, not an FPS fix.
Browser preparation and complete original goal acceptance remain open.
