# Pinned upstream versions

Every upstream input is pinned by tag **and** commit or digest. An entry marked "to pin" is chosen
in the phase listed and must be filled in before that phase's first commit that uses it.

Resolved on 2026-11-28.

## c2w and what its Dockerfile pulls (from c2w v0.8.5)

| Component | Pin | Where it is set |
|---|---|---|
| container2wasm | tag `v0.8.5`, commit `087c313479d51cdf255e4f28ded6ae7d8141297b` (2026-11-04) | `c2w/` submodule (Phase 1) |
| QEMU-Wasm (`ktock/qemu-wasm`) | `8604ed49a3cde392890b014a8d5a959c8a2fe72a` (QEMU 8.2.0 base) | `Dockerfile` `QEMU_REPO_VERSION` |
| Bochs (`ktock/Bochs`, comparison only) | `a88d1f687ec83ff82b5318f59dcecb8dab44fc83` | `Dockerfile` `BOCHS_REPO_VERSION` |
| Linux kernel, custom path (D1=B) | `v6.1` tag, torvalds/linux | `Dockerfile:490` (hard-coded) |
| emsdk for QEMU | `4.0.10` | `Dockerfile` `EMSDK_VERSION_QEMU` |
| emsdk (TinyEMU/Bochs) | `3.1.40` | `Dockerfile` `EMSDK_VERSION` |
| runc | `v1.3.0` | `Dockerfile` `RUNC_VERSION` |
| BusyBox | `1_38_0` (GitHub mirror) | `Dockerfile` `BUSYBOX_VERSION` |
| xterm-pty (emscripten-pty.js in QEMU build) | `v0.10.1` | `Dockerfile:718` |

Notes on upstream:

- Several c2w Dockerfile base images (`ubuntu:22.04`, `golang:*`, `emscripten/emsdk:*`, `gcc:14`,
  `rust:*`) are pinned by tag only. Phase 1 adds digest pins through `patches/`.
- `Dockerfile:718` runs `npm i xterm-pty@v0.10.1` inside the emsdk build container. That conflicts
  with the Bun-only rule, so Phase 1 replaces it with a checksum-verified tarball fetch through
  `patches/`.
- Unpinned clones inside the Dockerfile (wasi-vfs, wizer, and tini by tag, vmtouch at HEAD, pixman
  by tag) also get commit pins through `patches/`.

## Guest

| Component | Pin | Notes |
|---|---|---|
| `ubuntu:24.04` | `sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b` (multi-arch index) | candidate for D2 |
| `ubuntu:22.04` | `sha256:b000e69a50ff940390233025e7a337fb8469b509e2334fa4d018ac30f3e18cdb` (multi-arch index) | fallback for D2 |
| Stock kernel (D1=A, 24.04) | `linux-image-6.8.0-151-generic` / `linux-modules-6.8.0-151-generic` `6.8.0-151.151` | current at research time. Phase 1 pins the `.deb` SHA-256 values |
| Stock kernel (D1=A, 22.04) | `linux-image-5.15.0-204-generic` `5.15.0-204.214` | same |
| pahole (D1=B only) | Ubuntu 22.04 `dwarves 1.25-0ubuntu1~22.04.2` | kernel build stage |
| bpftrace | 24.04: `0.20.2-1ubuntu4.3`. 22.04: `0.14.0-1` | apt version pins in `guest/Dockerfile` |
| libbpf-tools | 24.04: `0.29.1+ds-1ubuntu7`. 22.04: not packaged | |
| systemd | 24.04: `255.4-1ubuntu8.19`. 22.04: `249.11-0ubuntu3.23` | |

## To pin later

| Component | Phase |
|---|---|
| bpftool source (only if D1=B) | 1 |
| `@xterm/xterm`, `xterm-pty` (Bun lockfile) | 1 |
| Bun version for CI | 1 |
| Playwright (via `bunx`) | 2 |
| GitHub Actions (`actions/checkout`, `docker/setup-buildx-action`, `docker/build-push-action`, `actions/upload-artifact`), by commit SHA | 2 |
| wrangler (via `bunx`) | 2 |
| Relay container base image and `c2w-net` build | 3 |

## Vendor sources read (for traceability, not build inputs)

| Repo | Commit |
|---|---|
| CrowdStrike/falcon-scripts | `a728cc92a33274b14abf2b03a095a8f1841b691c` |
| CrowdStrike/falcon-helm | `cf5ebe1b259159bd04484533038fc6ed8758fec2` |
| CrowdStrike/falcon-operator | `e22d665df583858f83409a3af830cb28b34884fa` |
