# Go / no-go: EDR agents in a c2w browser VM

Date: 2026-11-28. Inputs: [ARCHITECTURE.md](ARCHITECTURE.md) and
[AGENT_REQUIREMENTS.md](AGENT_REQUIREMENTS.md). Nothing has been built or measured yet, so every
performance statement below is a risk to measure in Phase 1, not a result.

## Verdict

| Goal | Verdict | Condition |
|---|---|---|
| Ubuntu guest boots in the browser, `bpftool feature probe` and a bpftrace execve tracepoint work | **GO** | c2w patches: host-mode boot (no runc), eBPF-capable kernel, `-cpu max`, more guest RAM |
| CI build in GitHub Actions and static deploy on Cloudflare Pages | **GO, with risk** | output chunking under 25 MiB. Disk and time on the 14 GB, 6 h runner are unmeasured |
| Agent package installs (`apt-get install ./pkg.deb`) | **Plausible** | enough guest RAM and disk for the install footprint (vendor sizing unknown) |
| Agent service starts in eBPF mode | **Uncertain** | depends on B1 (kernel support), B5 (CPU features), and B4 (speed) |
| Agent registers with the vendor cloud | **Low, but testable** | needs a self-hosted WebSocket relay (B2). Every other blocker must be cleared first |
| Lab results are representative of real-host EDR behaviour | **NO-GO** | emulation speed and environment differences make detection and performance results non-transferable. Use real KVM for that |

Recommendation: **proceed to Phase 1**, after you decide D1 and D2 below. Treat agent
registration as an experiment with a likely negative result. The value is the documented reason it
fails.

## Blockers, by severity

| # | Severity | Blocker | Evidence | Mitigation (c2w-side only) |
|---|---|---|---|---|
| B1 | Critical | **The kernel is not a vendor-supported kernel.** c2w builds plain `v6.1` (`uname -r` 6.1.0) from its own config. No vendor certifies it. Falcon "uses eBPF by default, but falls back to kernel mode on unsupported kernel versions", and kernel mode needs vendor modules for that exact kernel, which cannot exist here | `Dockerfile:490`. CS-HELM `values.yaml:9-10` | **M1: boot the stock, unmodified Ubuntu `linux-image-*-generic` kernel** inside QEMU-Wasm. It already has BTF, BPF LSM, ftrace, kprobes, audit, and fanotify. The only change is the `lsm=...,bpf` boot parameter. We will not spoof `uname` or the distro identity |
| B2 | Critical | **No usable network path to the vendor cloud from a static page.** `?net=browser` proxies only HTTP(S) through `fetch()`, is CORS-bound, and **terminates TLS with its own CA**, which breaks any pinned agent channel | `examples/networking/fetch/README.md`. `extras/c2w-net-proxy/main.go` | `?net=delegate=wss://...` to `c2w-net` on **your VPS**. It carries raw frames, so TLS stays end-to-end. Upstream `c2w-net` has no auth and no egress filter, so Phase 3 adds both (token-gated wss, default-deny allowlist) |
| B3 | High | **The c2w guest is a runc container, not a host.** Containerd default capabilities (no `SYS_ADMIN`, `BPF`, `PERFMON`), separate PID namespace, tmpfs on `/sys`, no tracefs/bpffs, no systemd. Falcon's own manifests require privileged, hostPID, and root | `cmd/create-spec/main.go:325-330,423`. CS-HELM `daemonset.yaml` | **Host mode**: patch c2w so the image boots as the VM's real OS with systemd as PID 1. With M1 this means replacing c2w's guest init and ISO rootfs with an ext4 or squashfs Ubuntu root on `/dev/vda`, plus a small systemd unit for c2w's `info` handshake (time, MAC, 9p mounts). c2w's QEMU-Wasm build, snapshot, packaging, network, and frontend stay |
| B4 | High | **Memory.** wasm32 caps at 4 GiB. c2w fixes `TOTAL_MEMORY` at 3000 MiB, with a 500 MB TCG cache inside it. Default guest RAM is 128 MiB, and every guest write goes to tmpfs (RAM). Vendor RAM and disk needs are unknown | `Dockerfile:866`. `config/qemu/args-x86_64.json.template` | The root disk lives in emscripten MEMFS (JS heap, outside Wasm memory), so disk writes do not use guest RAM. **Measured limit: guest RAM + TCG cache must stay at or below about 1.5 GiB** (see below). Shipped: 1024 MiB RAM + 256 MiB cache |
| B5 | High | **Speed.** Guest code is JIT-translated to Wasm by TCG. A systemd boot plus agent start (engine and model load, initial scans) may run long enough to trip vendor timeouts or watchdogs. Not measured yet | no upstream numbers for an Ubuntu systemd guest | Do the systemd boot natively at build time and ship the snapshot (`vm.state`), so the browser only resumes. Measure boot and selftest in Phase 1 before investing in Phase 3 |
| B6 | Medium | **CPU model.** No `-cpu` flag means `qemu64`: SSE3 only, no SSSE3, SSE4.x, POPCNT, AES-NI, or AVX. Any vendor binary built for x86-64-v2 or newer will die with SIGILL | `config/qemu/args-x86_64.json.template` | `-cpu max` (QEMU 8.2 TCG implements up to AVX2). The build-time snapshot and the browser run use the same QEMU source, so they match. Confirm with `/proc/cpuinfo` in Phase 1 and against the vendor CPU baseline (unknown). The guest will still identify as QEMU (CPUID, DMI), and we will not hide that |
| B7 | Medium | **Kernel feature gap** (custom-kernel path only). About 40 needed options are off, including ftrace, kprobes, BTF, BPF LSM, audit, fanotify, modules, kallsyms, IPv6, and netfilter. BTF needs pahole, which the build image lacks, and debug info strains the 14 GB runner | ARCHITECTURE section 4 | Config fragment, `dwarves` in the kernel stage, and a post-`olddefconfig` check that fails the build. Not needed with M1 (we still verify the stock config with the same check) |
| B8 | Medium | **Seat hygiene.** Every reload is a fresh VM, and every agent install is a new host record. Snapshot restore clones machine-id and hostname | design | Regenerate machine-id and hostname at runtime before install. Rely on the vendor retention and decommission settings (portal). Big UI warning. Decommission checklist in Phase 3 |
| B9 | Low | **Hosting.** Cloudflare Pages allows 25 MiB per file. The `.data` file is hundreds of MB, and the QEMU `.wasm` is built with `-g` | `Dockerfile:866-873` | Chunks, a SHA-256 manifest, and a reassembling loader. Strip DWARF. Immutable caching. Chrome first (upstream tests only Chrome) |
| B10 | Low | **CI cost.** Cold builds of emscripten QEMU, glib, the kernel, and a native snapshot boot. The GHA cache limit is 10 GB | design | buildx GHA cache, freeing preinstalled toolchains, `df -h` logging. Measure the first cold run |

A terminal outcome, not a blocker to engineer around: if an agent detects emulation or an
unsupported environment and refuses to run, we record the exact message and stop. No workaround.

## Decisions needed before Phase 1

**D1. Kernel strategy** (resolves B1 and B7)

| Option | For | Against |
|---|---|---|
| **A. Stock Ubuntu generic kernel** (recommended) | Vendor-certified binary. All eBPF, LSM, audit, and fanotify features present. Loadable modules. Best odds for the agent goal | Larger download. Slower boot under TCG (mitigated by the snapshot). Means more divergence from c2w's guest init (B3) |
| B. Custom c2w 6.1 plus our fragment (the prompt's plan) | Small and controlled. Closest to upstream c2w | Not vendor-supported, which almost certainly sinks the agent goal. Needs pahole and BTF build work |

The prompt's required check stays in both cases: the build fails unless the final kernel config
contains every option in AGENT_REQUIREMENTS section 4.

**D2. Ubuntu release**

| | 22.04 (kernel 5.15) | 24.04 (kernel 6.8), recommended |
|---|---|---|
| Falcon | all supported sensor versions | sensor 7.19.17219 or later |
| SentinelOne | unknown (portal) | unknown (portal) |
| Boot without initrd | no (`VIRTIO_BLK=m`) | yes (`VIRTIO_BLK=y`, `EXT4_FS=y`) |
| Packaged BPF tools | bpftrace 0.14, no libbpf-tools | bpftrace 0.20.2, libbpf-tools 0.29.1 |
| bpftool | neither release packages it standalone. With D1=A, `linux-tools-<kernel>-generic` matches the booted kernel. With D1=B, we build it from pinned upstream source | same |

Pick 22.04 instead if the SentinelOne portal shows your agent version does not support 24.04.

## Decisions taken (2026-11-28)

| Decision | Choice | Notes |
|---|---|---|
| D1 kernel | **A, stock Ubuntu kernel** `6.8.0-151-generic` | You proposed pithings/unkernel instead. It was evaluated and rejected for this goal: no kprobes, ftrace, perf events, BPF JIT, or aarch64-only user space ([UNKERNEL.md](UNKERNEL.md)) |
| D2 release | **Ubuntu 24.04** | Switch `guest/Dockerfile` to 22.04 if the SentinelOne portal requires it |
| B3 guest model | **host mode** patch in c2w (`GUEST_MODE=host`) | systemd is PID 1, the stock kernel boots from an ext4 `/dev/vda`, no runc |
| B6 CPU | `-cpu max` | TCG reports `QEMU TCG CPU version 2.5+` with `sse4_2 popcnt avx avx2 aes` |
| B4 memory | **1024 MiB guest RAM**, 2 vCPUs, 256 MiB TCG cache, 1 GiB free on the root disk | CI `env:` in build.yml. 1536 + 384 broke in the browser (next section) |

Local evidence (native QEMU 11.1 on the build host, same kernel command line and devices as the
browser, 2026-11-28):

| Check | KVM | TCG (`-cpu max`) |
|---|---|---|
| boot to the snapshot marker | about 10 s | 16 s |
| snapshot size (`vm.state`, 1536 MiB RAM, free pages zeroed first) | n/a | 174 MB |
| restore, then guest-selftest | 13/13 PASS | 13/13 PASS, 12 s from restore to the summary line |

Browser evidence (headless Chromium 159 via Playwright, `dist/` served by `web/serve.ts` on the
build host, 2026-11-28):

| Run | Guest RAM + TCG cache | Result |
|---|---|---|
| 1 | 1536 + 384 MiB, `-cpu max`, 2 vCPU | resumed in 5 s, then ext4 checksum errors and a QEMU worker crash: `TypeError: Cannot convert undefined to a BigInt` in `ffi_call_js` |
| 2 to 4 | 1536 + 384 MiB, x86-64-v2 or 1 vCPU | same crash |
| 5 | **1024 + 256 MiB**, `-cpu max`, 2 vCPU | **13/13 PASS**, no errors |

Cause (found in the shipped `out.js`): emscripten's libffi glue, which QEMU-Wasm uses for every
TCG helper call, reads arguments with signed shifts such as `HEAPU64[(arg_ptr>>3)+0>>>0]`.
Upstream c2w reserves 3000 MiB of Wasm memory, and with 1.5 GiB of guest RAM QEMU's heap and thread
stacks land above 2 GiB. Addresses at or above 2^31 then turn negative: helper arguments are read
from the wrong place (the corrupt crc32c behind the ext4 errors), or out of range as `undefined`
(the crash). Upstream c2w defaults to 128 MiB of guest RAM, so it never crosses 2 GiB. patches/0001
now refuses `VM_MEMORY_SIZE_MB + TB_SIZE` above 1536 MiB. Fixing libffi's emscripten port to use
unsigned shifts would lift the limit; that is upstream work, not done here.

Timings for run 5, from page load:

| Step | Browser (QEMU-Wasm) | Native TCG |
|---|---|---|
| download and decode 255 MiB from localhost, resume `vm.state` | 5 s | n/a |
| shell ready, selftest starts | 35 s | 12 s from restore to selftest done |
| guest-selftest total | 318 s | 10 s |
| bpftool feature probe | 56 s | 1 s |
| bpftrace execve one-liner (LLVM compile + attach + event) | 71 s | 4 s |
| kernel-config check (bash + grep heavy) | 160 s | 4 s |

Time to shell, same browser setup, as the console path was trimmed (2026-11-28):

| Console path | Shell ready after page load | Typing round trip |
|---|---|---|
| agetty + login + PAM + motd | about 50 s | 63 to 122 ms |
| root bash, no login | about 29 s | 54 to 62 ms |
| one c2w-session process on resume, lean rc | about 17 s | |
| shell started before the snapshot (shipped) | about 12 s | 29 to 66 ms; smoke median 107 ms during load |

The reason each step helps: after a resume QEMU's translation cache is empty, so every new guest
process pays to translate its code again.

So user-space work runs roughly 20 to 60 times slower than native TCG. Short kernel paths (BPF
load and attach) stay within a few seconds.
