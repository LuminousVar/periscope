# Pinned upstream versions

Every upstream input is pinned by tag **and** commit or digest. Resolved on 2026-11-28. Script
URLs and packages were picked only from releases at least two weeks old at that date.

## c2w and what its Dockerfile pulls

| Component | Pin | Where it is set |
|---|---|---|
| container2wasm | tag `v0.8.5`, commit `087c313479d51cdf255e4f28ded6ae7d8141297b` (2026-11-04) | `c2w/` submodule, checked by `scripts/apply-patches.sh` |
| QEMU-Wasm (`ktock/qemu-wasm`) | `8604ed49a3cde392890b014a8d5a959c8a2fe72a` (QEMU 8.2.0 base) | c2w `Dockerfile` `QEMU_REPO_VERSION` (upstream) |
| emsdk for QEMU | `docker.io/emscripten/emsdk:4.0.10@sha256:90b757eb11fa9a0e3ce4d2d9f76d932a56018e4accc37b5a28b2783751e60eb7` | `patches/0001` (`EMSDK_QEMU_IMAGE`) |
| ubuntu 22.04 (c2w build stages) | `docker.io/library/ubuntu:22.04@sha256:b000e69a50ff940390233025e7a337fb8469b509e2334fa4d018ac30f3e18cdb` | `patches/0001` (`UBUNTU2204_IMAGE`) |
| golang (create-spec, get-qemu-state) | `docker.io/library/golang:1.26-bookworm@sha256:ea47ee45f1284d60f9cc09cb2c3bb4f508c256b640bd8bb30342ff13d1adcb52` (Go 1.26.11) | `patches/0001` (`GOLANG_IMAGE`) |
| gcc (native QEMU for the snapshot) | `docker.io/library/gcc:14@sha256:6afe6f6b109bb84ff37dd4dc3ceee69cb617a2a99083cafff96d1efd62fb0b6d` | `patches/0001` (`GCC_IMAGE`) |
| xterm-pty `emscripten-pty.js` (linked into QEMU) | `0.10.1`, tarball SHA-256 `ca1c31fd4c9ab1506c0e6619ee358d4260775b7045f10a5631b36f0ba9a8434a` | `patches/0001` (replaces upstream's `npm i`) |
| glib / pixman / zlib / libffi (emscripten) | `2.75.0` / `pixman-0.42.2` / `v1.3.2` / `adbcf2b2` | upstream c2w `Dockerfile` ARGs |
| Bochs, TinyEMU, runc, BusyBox, wasi-sdk, wizer | upstream values | not used by the `GUEST_MODE=host` browser build |

Upstream c2w stages that GUEST_MODE=host does not build (container-mode init, runc, the v6.1
kernel build, Bochs, TinyEMU) still have tag-only base images and unpinned clones. They are left
as upstream to keep the patch small.

## Guest

| Component | Pin | Where |
|---|---|---|
| base image | `docker.io/library/ubuntu:24.04@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b` (multi-arch index) | `guest/Dockerfile` |
| APT archive | snapshot `20261128T000000Z` on snapshot.ubuntu.com | `guest/Dockerfile` (`APT_SNAPSHOT`) |
| kernel | `linux-image-6.8.0-151-generic` / `linux-modules-6.8.0-151-generic` `6.8.0-151.151` (stock, unmodified) | `guest/Dockerfile` (`KVER`, `KPKG`) |
| bpftool | `linux-tools-6.8.0-151-generic` `6.8.0-151.151` (matches the booted kernel) | `guest/Dockerfile` |
| bpftrace | `0.20.2-1ubuntu4.3` | `guest/Dockerfile` |
| libbpf-tools | `0.29.1+ds-1ubuntu7` | `guest/Dockerfile` |
| systemd | `255.4-1ubuntu8.19` | `guest/Dockerfile` |
| w3m | `0.5.3+git20230121-2ubuntu5` (from the APT snapshot) | `guest/Dockerfile` |
| X.Org server (`xserver-xorg-core`) | `2:21.1.12-1ubuntu1.9` (from the APT snapshot) | `guest/Dockerfile` |
| `xserver-xorg-input-libinput` | `1.4.0-1ubuntu24.04.1` (from the APT snapshot) | `guest/Dockerfile` |
| xinit, x11-xserver-utils | `1.4.1-0ubuntu5`, `7.7+10build2` (from the APT snapshot) | `guest/Dockerfile` |
| matchbox-window-manager | `1.2.2+git20200512-1build1` (from the APT snapshot) | `guest/Dockerfile` |
| NetSurf (`netsurf-gtk`) | `3.11-1build5` (from the APT snapshot) | `guest/Dockerfile` |
| fonts-dejavu-core | `2.37-8` (from the APT snapshot) | `guest/Dockerfile` |
| clang / libbpf-dev (build stage only, for the hook-matrix objects) | from the same APT snapshot | `guest/Dockerfile` |

## Web

| Component | Pin | Where |
|---|---|---|
| Bun | `1.4.0` (`34cbb9a40b4bd1bd767d134a7065e66c2432a676`) | `.github/workflows/build.yml` (`BUN_VERSION`) |
| `@xterm/xterm` | `5.5.0` | `web/package.json`, `web/bun.lock` |
| `@xterm/addon-fit` | `0.10.0` | same |
| `@xterm/addon-webgl` | `0.18.0` | same |
| `typescript` (type check only) | `6.0.3` | same |
| `xterm-pty` (page side) | `0.12.0` | same |
| `playwright` | `1.65.1` (2026-11-13) | same |
| `wrangler` (via bunx) | `4.162.0` (2026-11-13) | `.github/workflows/build.yml` (`WRANGLER_VERSION`) |

## GitHub Actions

| Action | Tag | Commit |
|---|---|---|
| actions/checkout | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| actions/setup-go | v7.0.0 | `b7ad1dad31e06c5925ef5d2fc7ad053ef454303e` |
| actions/upload-artifact | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| actions/download-artifact | v8.0.2 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |
| docker/setup-buildx-action | v4.4.1 | `f87e5991a6d7451dcb8d9637bfbc97413f497069` |
| crazy-max/ghaction-github-runtime | v4.0.0 | `04d248b84655b509d8c44dc1d6f990c879747487` |
| oven-sh/setup-bun | v2.2.0 | `0c5077e51419868618aeaa5fe8019c62421857d6` |
| actions/upload-pages-artifact | v5.0.0 | `fc324d3547104276b827a68afc52ff2a11cc49c9` |
| actions/deploy-pages | v5.0.1 | `368f82528645a54fb793d4d04e342629a3f51346` |
| runner image | `ubuntu-24.04` | pinned instead of `ubuntu-latest`, so a runner image switch cannot change the build |

## Relay

| Component | Pin | Where |
|---|---|---|
| c2w-net | built from the `c2w/` submodule (v0.8.5) | `relay/Containerfile` |
| golang (build stage) | `docker.io/library/golang:1.26-bookworm@sha256:ea47ee45f1284d60f9cc09cb2c3bb4f508c256b640bd8bb30342ff13d1adcb52` | `relay/Containerfile` |
| alpine (runtime, nftables) | `docker.io/library/alpine:3.24.3@sha256:be2656061b536c1883c4034790e21d0a09c5aaaf51968b89368a3c0371ea2c9a` | `relay/Containerfile` |
| Caddy | `docker.io/library/caddy:2.11.8-alpine@sha256:f6228111e5fafa1a5238258d0858e103f10599b8d1659a146e7726681a002bb9` | `relay/run.sh` |

## Upstream projects read, not used

| Repo | Commit |
|---|---|
| pithings/unkernel | `bc6e5ba6a06f6fd729a240d8774ec84c8e8dca66` |
