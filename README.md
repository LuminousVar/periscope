# ebpf-wasm-sandbox

An EDR agent feasibility lab: an x86_64 Linux guest with an eBPF-enabled kernel, emulated in the
browser with [container2wasm](https://github.com/container2wasm/container2wasm) (c2w), built in
GitHub Actions and hosted as static files.

The question it answers: can a licensed SentinelOne Linux agent or CrowdStrike Falcon Linux sensor
(lab tenant only) install and register inside this emulated guest, with no change to vendor binaries?

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Research: c2w internals, vendor requirements, go/no-go | done, waiting for review (D1, D2 in GO_NO_GO) |
| 1 | Baseline browser VM with eBPF kernel and guest selftest | not started |
| 2 | GitHub Actions build, chunked output, Cloudflare Pages deploy | not started |
| 3 | Runtime-only agent injection, self-hosted relay | not started |
| 4 | Feasibility report (Indonesian) | not started |

## Documents

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how c2w builds and runs an x86_64 guest in the browser.
- [docs/AGENT_REQUIREMENTS.md](docs/AGENT_REQUIREMENTS.md): what the vendors publish, and what must be pulled from their portals.
- [docs/GO_NO_GO.md](docs/GO_NO_GO.md): feasibility verdict and blockers ranked by severity.
- [VERSIONS.md](VERSIONS.md): every pinned upstream version.

## Hard rules

- Vendor installers (.deb/.rpm), site tokens, CIDs, and provisioning tokens never go into this repo,
  workflow logs, build artifacts, or any deployed output. They enter the guest only at runtime from
  the operator's own disk.
- Vendor binaries are never modified, unpacked and repacked, or run with their checks bypassed. If an
  agent refuses to run, we record why and stop.
