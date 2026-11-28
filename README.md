# ebpf-wasm-sandbox

Periscope is an x86_64 Ubuntu 24.04 machine that runs in a browser tab. It boots Ubuntu's own
kernel, so eBPF works the way it does on a server: BTF, kprobes, fentry, BPF LSM, bpftrace. The
machine is emulated by QEMU compiled to WebAssembly ([container2wasm](https://github.com/container2wasm/container2wasm),
patched), built by GitHub Actions and served as static files.

The project exists to test eBPF-based endpoint agents in a disposable machine. That part (installing
an agent at runtime) isn't built yet. What works today:

- a desktop in the page with a terminal, a text-mode web browser, an eBPF check runner, settings and
  documentation;
- a Display window with the machine's screen (1024×768 VGA, keyboard and mouse), running NetSurf, a
  small graphical browser;
- `guest-selftest`, which passes 13 of 13 checks in headless Chromium (tracepoint, kprobe, fentry and
  LSM programs load and attach; bpftrace sees an `execve`);
- internet access through a relay you run yourself ([docs/RELAY.md](docs/RELAY.md)).

Measured locally in headless Chromium: the first visit downloads about 260 MiB and later visits load
from the browser's cache. A shell is ready about 14 seconds after the page starts loading, a
keystroke shows up in about 12 ms, and a short command answers in about a tenth of a second.
Programs that do real work are slow: the selftest takes about 6 minutes.

## Deploy with GitHub Actions

As a normal user:

```bash
cd "$HOME/Code/Projects/ebpf-wasm-sandbox"
git remote add origin git@github.com:<you>/ebpf-wasm-sandbox.git
git push -u origin main
```

Then add these under Settings > Secrets and variables > Actions:

| Kind | Name | Value |
|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | an API token with the *Cloudflare Pages: Edit* permission |
| secret | `CLOUDFLARE_ACCOUNT_ID` | your Cloudflare account id |
| variable, optional | `CF_PAGES_PROJECT` | the Pages project name (default `ebpf-wasm-sandbox`) |
| variable, optional | `GH_PAGES` | `true` to publish on GitHub Pages as well; also set Settings > Pages > Source to *GitHub Actions* |

Every push to `main` runs `.github/workflows/build.yml`. It builds the guest image and the patched
c2w, converts the image into a browser machine, and packs `dist/`. Then three jobs run on it: `smoke`
boots `dist/` in headless Chromium and reports the selftest, `deploy` publishes to Cloudflare Pages
(skipped with a warning when the secrets are missing), and `pages` publishes to GitHub Pages when
`GH_PAGES` is `true`. The `dist` artifact is kept for 7 days either way.

The first run compiles QEMU twice (for WebAssembly and natively) and takes well over an hour. Later
runs reuse that from the Actions cache.

The page needs two headers, COOP and COEP, to get the shared memory QEMU's threads use. Cloudflare
Pages sends them from `_headers`. GitHub Pages can't send headers, so there the page installs a small
service worker (`web/public/coi-sw.js`) that adds them, and reloads once.

## Run it locally

You need Docker with buildx or rootless Podman, and Bun. As a normal user:

```bash
cd "$HOME/Code/Projects/ebpf-wasm-sandbox"
git submodule update --init
scripts/build-local.sh
bun run web/serve.ts
```

Then open http://127.0.0.1:8080/ in Chrome, Edge or Firefox. To skip the build, download the `dist`
artifact from a workflow run, unzip it and run `bun run web/serve.ts --dir <unzipped folder>`.

Two URL parameters are useful for testing: `?selftest=1` runs the selftest right after the shell
starts, and `?net=delegate=wss://host/?token=...` connects a relay without going through Settings.

## Repository layout

| Path | Contents |
|---|---|
| `c2w/` | container2wasm v0.8.5 as a git submodule, never edited in place |
| `patches/` | our changes to c2w, and to QEMU-Wasm in `patches/qemu/`, applied by `scripts/apply-patches.sh` |
| `guest/` | the guest image: Dockerfile, systemd units, the boot handshake, a small C helper, BPF test programs |
| `kernel/` | the kernel options the guest must have, and the check that fails the build without them |
| `relay/` | the network relay: c2w-net behind an egress filter, Caddy for TLS and the token check |
| `scripts/` | `apply-patches.sh`, `build-local.sh`, `guest-selftest.sh` |
| `web/` | the page (Bun, TypeScript), `build.ts`, `serve.ts`, `smoke.ts` |
| `docs/` | [using Periscope](docs/USING.md), [the relay](docs/RELAY.md), [architecture](docs/ARCHITECTURE.md), [why not unkernel](docs/UNKERNEL.md), [credits](docs/CREDITS.md) |
| `VERSIONS.md` | every upstream version, pinned |

## Secrets

Agent packages, enrollment tokens and tenant identifiers never go into this repository, the
workflow, its logs or artifacts, or the published site. When agent installs exist, they will read
these from the user's own disk at runtime, into the tab's memory only. The relay's token lives in
`relay/.env`, which git ignores.

Agent binaries are used as the vendor ships them. If an agent refuses to run in this machine, the
reason gets written down; it does not get worked around.
