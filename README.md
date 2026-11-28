# ebpf-wasm-sandbox

An EDR agent feasibility lab: an x86_64 Ubuntu 24.04 guest with its **stock, eBPF-capable kernel**,
emulated in the browser by a patched [container2wasm](https://github.com/container2wasm/container2wasm)
(QEMU-Wasm), built in GitHub Actions and hosted as static files on Cloudflare Pages.

The question it answers: can a licensed SentinelOne Linux agent or CrowdStrike Falcon Linux sensor
(lab tenant only) install and register inside this emulated guest, with no change to vendor binaries?

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Research: c2w internals, vendor requirements, go/no-go | done ([GO_NO_GO.md](docs/GO_NO_GO.md)) |
| 1 | Browser VM: stock kernel, systemd, eBPF tools, guest selftest | done; selftest 13/13 PASS in headless Chromium (QEMU-Wasm) and under native QEMU |
| 2 | GitHub Actions build, chunked output, smoke test, Cloudflare Pages deploy | done; the same stages built and passed locally with Podman, the workflow itself has not run on GitHub yet |
| 3 | Runtime-only agent injection, self-hosted relay | not started |
| 4 | Feasibility report (Indonesian) | not started |

## Getting it running on GitHub

normal user:

```bash
cd "$HOME/Code/Projects/ebpf-wasm-sandbox"
git remote add origin git@github.com:<you>/ebpf-wasm-sandbox.git
git push -u origin main
```

Then in the GitHub repository, under Settings > Secrets and variables > Actions:

| Kind | Name | Value |
|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | an API token with the *Cloudflare Pages: Edit* permission |
| secret | `CLOUDFLARE_ACCOUNT_ID` | your Cloudflare account id |
| variable (optional) | `CF_PAGES_PROJECT` | Pages project name, default `ebpf-wasm-sandbox` (created on the first deploy) |
| variable (optional) | `GH_PAGES` | `true` to also publish on GitHub Pages (also set Settings > Pages > Source to *GitHub Actions*) |

GitHub Pages cannot send the COOP/COEP headers QEMU-Wasm needs, so on such hosts the page installs a
small service worker (`web/public/coi-sw.js`) that adds them and reloads once. Cloudflare Pages sends
the headers itself (`_headers`).

Each push to `main` runs `.github/workflows/build.yml`:

1. builds the guest image and the patched c2w, then converts the image to a browser VM;
2. packs `dist/` (chunks under 25 MiB with SHA-256, manifest, page) and uploads it as the `dist` artifact;
3. `smoke`: boots `dist/` in headless Chromium and waits for `guest-selftest`'s summary. It reports only and does not block the deploy;
4. `deploy`: `wrangler pages deploy dist`. It is skipped with a warning if the two secrets are not set.
5. `pages`: GitHub Pages, only when `GH_PAGES` is `true`.

The first run is long (QEMU for emscripten, glib, and native QEMU are compiled). Later runs reuse
the toolchain from the Actions cache.

## Running it locally

Needs Docker with buildx, or rootless Podman, plus Bun. normal user:

```bash
cd "$HOME/Code/Projects/ebpf-wasm-sandbox"
git submodule update --init
scripts/build-local.sh
bun run web/serve.ts
```

Open http://127.0.0.1:8080/ in Chrome, Edge or Firefox. The page is a small desktop called
Periscope: a top bar with the machine's state, a dock, and windows for the Terminal (the guest's
console), Probes (runs `guest-selftest` and shows each check), EDR Agent (the planned install and the
seat-hygiene warning), Documentation (these docs, rendered), Settings (wallpaper, relay, terminal,
storage), and System (machine facts, startup timeline, copyable summary). Guest hostnames are
`periscope-` plus six hex digits.

URL parameters:

| Parameter | Effect |
|---|---|
| `?selftest=1` | run `guest-selftest` on the console right after boot |
| `?net=delegate=wss://host/path` | network through a c2w-net WebSocket relay (Phase 3 provides a locked-down one) |

Without a relay the VM has no network. The page needs COOP/COEP headers (`_headers`, `web/serve.ts`),
WebCrypto (https or localhost), and a desktop-class amount of memory.

What to expect (measured locally, headless Chromium): a 257 MiB first download (cached afterwards in
Cache Storage), QEMU resumes about 3 s after the files are in, and the shell is ready about 12 s
after page load. Typing round trips (key, guest echo, rendered) take 30 to 110 ms. Heavier work is
slow: the full selftest takes about 4 minutes, a bpftrace one-liner about a minute to start. The
guest has 2 vCPUs and 1 GiB of RAM; QEMU-Wasm cannot go much higher yet (docs/GO_NO_GO.md, B4).

## Layout

| Path | What |
|---|---|
| `c2w/` | container2wasm v0.8.5 as a submodule. Never edited in git; `patches/` is applied at build time |
| `patches/` | our c2w changes: `GUEST_MODE=host`, `LOAD_MODE=raw`, cacheable stages, pinned images |
| `guest/` | guest image: Dockerfile, systemd units, the c2w handshake, BPF hook-matrix sources |
| `kernel/` | required kernel options and the verifier that fails the build on a miss |
| `scripts/` | `apply-patches.sh`, `build-local.sh`, `guest-selftest.sh` (installed in the guest) |
| `web/` | page (Bun), `build.ts` (chunks and manifest), `serve.ts`, `smoke.ts` (Playwright) |
| `_headers` | Cloudflare Pages headers (COOP, COEP, CORP, immutable caching) |
| `docs/` | [ARCHITECTURE](docs/ARCHITECTURE.md), [AGENT_REQUIREMENTS](docs/AGENT_REQUIREMENTS.md), [GO_NO_GO](docs/GO_NO_GO.md), [UNKERNEL](docs/UNKERNEL.md) |
| `VERSIONS.md` | every pinned upstream version |

## Hard rules

- Vendor installers (.deb/.rpm), site tokens, CIDs, and provisioning tokens never go into this repo,
  workflow logs, build artifacts, or any deployed output. They enter the guest only at runtime from
  the operator's own disk (Phase 3). `.gitignore` blocks the obvious file names.
- Vendor binaries are never modified, unpacked and repacked, or run with their checks bypassed. If an
  agent refuses to run, we record why and stop.
