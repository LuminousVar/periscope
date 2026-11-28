# c2w architecture notes

All references are to upstream container2wasm tag **v0.8.5**, commit
`087c313479d51cdf255e4f28ded6ae7d8141297b`, the commit we plan to pin as the `c2w/` submodule
(see [VERSIONS.md](../VERSIONS.md)). `main` was 20 commits ahead at research time (2026-11-28), with
toolchain bumps only. The guest, init, and network code is the same.

Sources read: `README.md`, `Dockerfile`, `embed.go`, `Makefile`, `cmd/c2w`, `cmd/init`,
`cmd/create-spec`, `cmd/c2w-net`, `config/qemu/*`, `config/bochs/*`, `examples/emscripten`,
`examples/emscripten-simple`, `examples/wasi-browser`, `examples/networking/*`, `extras/c2w-net-proxy`.

## 1. Which emulator runs x86_64 in the browser

c2w has two browser paths for an x86_64 image:

| Path | Command | Emulator | Cores | Output |
|---|---|---|---|---|
| WASI on browser | `c2w IMAGE out.wasm` | Bochs (`ktock/Bochs` @ `a88d1f68`), wasi-sdk, asyncify, wizer pre-init, runs through `browser_wasi_shim` in a Worker | 1 | one `out.wasm` with the rootfs packed in by wasi-vfs |
| emscripten | `c2w --to-js IMAGE dir/` | QEMU-Wasm (`ktock/qemu-wasm` @ `8604ed49`, QEMU **8.2.0**) with a wasm32 TCG backend that compiles guest code to Wasm at runtime | N (MTTCG) | `out.js`, `qemu-system-x86_64.wasm`, `qemu-system-x86_64.data`, `load.js`, `arg-module.js` |

**Different from the prompt.** The prompt says the x86_64 browser target is Bochs. In v0.8.5,
`--to-js` builds the `js` stage. For amd64 that is `js-amd64`, which is
`FROM js-qemu-amd64` (`Dockerfile:1063`), so the emulator is QEMU-Wasm. There is a
`js-bochs-amd64` stage (`Dockerfile:1044-1061`), but no flag selects it. The only way in is
`--target-stage js-bochs-amd64`, which also forces `OPTIMIZATION_MODE=native`.

**Choice: QEMU-Wasm (`--to-js`).** Reasons: JIT instead of an interpreter, multi-core MTTCG,
virtio-net over WebSocket, virtio-9p file sharing, and a boot snapshot that is restored in the
browser. Bochs (`cpu: ips=40000000, model=corei7_haswell_4770`, `config/bochs/bochsrc.template:9`)
stays available only as a comparison point.

## 2. How `c2w --to-js` produces its output

1. `cmd/c2w/main.go` exports the source image to a temp dir (`prepareSourceImg`, line 319), then
   runs:
   `docker buildx build --target=js --platform=linux/amd64 --build-arg TARGETARCH=amd64 ... --output type=local,dest=DIR`.
2. The Dockerfile is embedded in the `c2w` binary (`embed.go`, `//go:embed Dockerfile`) unless
   `--dockerfile` is given. `--assets DIR` adds `--build-context assets=DIR` (line 207). Without it,
   the `assets` stage clones `SOURCE_REPO@SOURCE_REPO_VERSION=v0.8.5` from GitHub
   (`Dockerfile:56-65`). That stage supplies `config/` and the Go sources for `init` and
   `create-spec`.
   **For our fork:** build `c2w` from the patched submodule, so the embedded Dockerfile is ours,
   and pass `--assets c2w/` so the build uses our patched configs and init, not a fresh clone.
3. `--build-arg K=V` reaches any Dockerfile `ARG`. Relevant ones: `VM_MEMORY_SIZE_MB` (default
   128), `VM_CORE_NUMS` (1), `QEMU_MIGRATION` (true), `LOAD_MODE` (`single` or `separated`),
   `LINUX_LOGLEVEL`, `INIT_DEBUG`.

Build graph for `js-amd64`:

| Stage | Line | What it does |
|---|---|---|
| `bundle-dev` | 99 | `create-spec` unpacks the image layers into `/out/oci/rootfs` and writes `image.json`, `spec.json` (OCI runtime spec), and `initconfig.json` |
| `linux-amd64-dev-common` | 486-490 | `git clone -b v6.1 --depth 1 https://github.com/torvalds/linux` |
| `linux-amd64-dev-qemu` | 693-700 | copies `config/qemu/linux_x86_config` to `.config`, `make ... all`, outputs `bzImage` |
| `rootfs-amd64-dev` | 582-591 | busybox, `/sbin/init` (c2w Go init), runc, tini, vmtouch, plus `/oci/*`, packed with `mkisofs -R -o rootfs.bin` |
| `qemu-x86_64-pack` | 803-823 | builds **native** QEMU from the same qemu-wasm source, boots the VM once at build time, and saves a migration snapshot `/pack/vm.state` (`get-qemu-state`) |
| `qemu-config-dev-amd64` | 747 | renders `config/qemu/args-x86_64.json.template` into `arg-module.js` |
| `qemu-emscripten-dev-amd64` | 864-884 | QEMU built with emsdk 4.0.10: `-O3 -g`, pthreads, `PROXY_TO_PTHREAD`, fixed `TOTAL_MEMORY=3000 MiB`, ES6 module. `file_packager.py` packs `/pack` into `.data` plus `load.js` |

QEMU arguments (`config/qemu/args-x86_64.json.template`):

```
-incoming file:/pack/vm.state            (when QEMU_MIGRATION=true)
-nographic -m ${VM_MEMORY_SIZE_MB}M -accel tcg,tb-size=500,thread=multi -smp N,sockets=N
-drive if=virtio,format=raw,file=/pack/rootfs.bin
-kernel /pack/bzImage
-append "... console=ttyS0 root=/dev/vda rootwait acpi=off ro ... QEMU_MODE=1 init=/sbin/tini -- /sbin/init"
-virtfs local,path=/,mount_tag=wasi0       (the emscripten FS root)
-virtfs local,path=/pack,mount_tag=wasi1
-netdev socket,id=vmnic,connect=127.0.0.1:8888 -device virtio-net-pci,netdev=vmnic
```

There is no `-cpu`, so the guest sees QEMU's default `qemu64` model (see the CPU blocker in
[GO_NO_GO.md](GO_NO_GO.md)). There is no `-initrd`.

## 3. What actually runs in the guest

c2w boots Linux, then runs the image as a **runc container**. It does not boot the image as an OS.
From `cmd/init/main.go` and `cmd/create-spec/main.go`:

1. The kernel runs `tini -- /sbin/init`, where `/sbin/init` is c2w's static Go init, not the image's.
2. Init mounts, from `initconfig.json`: `proc`; **tmpfs on `/sys`** (not sysfs,
   `create-spec:423`); tmpfs on `/run`, `/tmp`, `/var`, `/mnt`, and `/etc`; `cgroup2`; and an
   overlay at `/run/rootfs` with lower `/oci/rootfs` (on the read-only ISO) and upper
   `/run/rootfs-upper` on **tmpfs**.
3. In QEMU mode it prints `==========`, the point where the build-time snapshot is taken
   (`init:160`). Then it polls the 9p tag `wasi1` until `/mnt/wasi1/info` exists. The browser
   writes that file.
4. It parses `info`: `t:` epoch time, `n:` MAC address (enables eth0 and runs udhcpc), `m:` and
   `mr:` bind mounts from `wasi0`, `c:` command, `e:` entrypoint, `env:`.
5. It writes `/run/bundle/config.json` and runs `runc run -b /run/bundle foo`. The spec comes from
   containerd's `GenerateSpecWithPlatform` (`create-spec:325-330`): new PID, mount, IPC, and UTS
   namespaces, the **host** network namespace, containerd's **default capability set** (no
   `CAP_SYS_ADMIN`, `CAP_BPF`, or `CAP_PERFMON`), masked and read-only `/proc` paths, and seccomp
   off (line 376).
6. When the container exits, init runs `poweroff -f`.

Consequences for this project:

- The shell the user gets is PID 1 of a container, not systemd on a host. `bpftool prog load`,
  `bpftrace`, and an EDR agent would all fail on capabilities alone.
- The VM-level `/sys` is tmpfs. tracefs, debugfs, bpffs, and securityfs are never mounted.
- Every write lands in tmpfs, which is guest RAM.

**Planned c2w patch ("host mode").** In init, after the overlay mount and the `info` handling,
skip runc and `switch_root` into `/run/rootfs`, then exec the image's `/sbin/init` (systemd). The
image then runs as the real OS of the VM. This changes c2w only. It does not touch any vendor
binary.

## 4. Guest kernel version and .config

| Item | Where | Value |
|---|---|---|
| Source | `Dockerfile:490` | `git clone -b v6.1 --depth 1` from torvalds/linux. Hard-coded, no build arg. `uname -r` is `6.1.0`, without stable fixes |
| Config used by `--to-js` | `config/qemu/linux_x86_config` | a full `.config` (2879 lines), not a fragment |
| Config used by WASI/Bochs | `config/bochs/linux_x86_config` | a separate full `.config` |
| Toolchain | `Dockerfile:483-490` | `ubuntu:22.04`, `gcc-x86-64-linux-gnu` 11.4, flex, bison, bc, gperf, libelf-dev |
| pahole | none | `CONFIG_PAHOLE_VERSION=0`. BTF cannot be generated as is |
| Dump final config | stage `linux-amd64-config-qemu` | `c2w --target-stage linux-amd64-config-qemu ...` writes the post-`olddefconfig` `.config` |

State of the options this project needs, in c2w's `config/qemu/linux_x86_config`:

| Present | Missing |
|---|---|
| `BPF`, `BPF_SYSCALL`, `HAVE_EBPF_JIT`, `CGROUP_BPF`, `CGROUPS`, `NAMESPACES`, `PERF_EVENTS`, `SECCOMP_FILTER`, `DEVTMPFS`, `FHANDLE`, `INOTIFY_USER`, `OVERLAY_FS`, `ISO9660_FS`, `EXT4_FS`, `9P_FS`, `VIRTIO_BLK`, `VIRTIO_NET`, `SMP`, `LSM="landlock,lockdown,yama,loadpin,safesetid,integrity,bpf"` (string only) | `BPF_JIT`, `DEBUG_INFO`, `DEBUG_INFO_BTF`, `FTRACE` and everything under it (`FUNCTION_TRACER`, `DYNAMIC_FTRACE`, `FTRACE_SYSCALLS`, `BPF_EVENTS`), `KPROBES`, `KPROBE_EVENTS`, `UPROBE_EVENTS`, `SECURITY`, `SECURITYFS`, `BPF_LSM`, `FANOTIFY`, `AUDIT`, `AUDITSYSCALL`, `NET_SCHED`, `NET_CLS_BPF`, `NET_SCH_INGRESS`, `MODULES`, `KALLSYMS`, `DEBUG_FS`, `KEYS`, `SYSVIPC`, `IPV6`, `NETFILTER`, `AUTOFS_FS`, `BLK_DEV_INITRD`, `ACPI`, `IKHEADERS` |

How to override: patch `Dockerfile` in our fork so the kernel stage installs `dwarves` (pahole 1.25
in Ubuntu 22.04), runs `scripts/kconfig/merge_config.sh` with `kernel/*.config` on top of
`config/qemu/linux_x86_config`, runs `olddefconfig`, and **fails if any required symbol did not
survive**. Patches live in `patches/` and are applied to the pinned submodule by a script.

Option to decide before Phase 1 (raised in GO_NO_GO): boot an **unmodified Ubuntu kernel package**
in QEMU-Wasm instead of the custom 6.1.0. I checked `/boot/config-*` inside the current
`linux-modules-*-generic` packages (2026-11-28):

| Option | 22.04 `5.15.0-204-generic` | 24.04 `6.8.0-151-generic` |
|---|---|---|
| `BPF_JIT`, `DEBUG_INFO_BTF`, `BTF_MODULES`, `BPF_LSM` | y | y |
| `FTRACE_SYSCALLS`, `KPROBE_EVENTS`, `UPROBE_EVENTS`, `DYNAMIC_FTRACE_WITH_DIRECT_CALLS` | y | y |
| `AUDIT`, `AUDITSYSCALL`, `FANOTIFY`, `FANOTIFY_ACCESS_PERMISSIONS`, `SECURITYFS` | y | y |
| `CONFIG_LSM` | no `bpf` (add `lsm=...,bpf` on the kernel command line) | same |
| `VIRTIO_BLK` / `VIRTIO_NET` | m / m (needs an initrd) | y / y |
| `EXT4_FS`, `SQUASHFS` | y | y |
| `ISO9660_FS`, `OVERLAY_FS`, `9P_FS` | m | m |

So the 24.04 kernel can boot straight from an ext4 or squashfs `/dev/vda` with no initrd, then load
`overlay` and `9p` from `/lib/modules` on the rootfs. The 22.04 kernel needs its initrd. Either
way the kernel is the stock vendor-certified binary. Enabling BPF LSM is a boot parameter, not a
kernel change.

## 5. Browser networking

There are three modes, chosen by URL query in `examples/emscripten/htdocs/index.html`:

| Mode | How it works | Server needed | Can carry EDR traffic |
|---|---|---|---|
| none | `-netdev socket` never connects | no | no |
| `?net=browser` | `c2w-net-proxy.wasm` (Go, gvisor-tap-vsock) runs in a Worker. `stack.js` replaces `window.WebSocket` with an in-page mock, so QEMU's socket netdev frames go to that stack. The stack offers only an HTTP/HTTPS proxy at `192.168.127.253:80`. HTTPS is **terminated with a per-session CA** (`/.wasmenv/proxy.crt`) and re-sent through `fetch()` | no (static only) | **no**: HTTP(S) only, CORS-bound, forbidden headers stripped, TLS intercepted |
| `?net=delegate=ws://HOST:PORT` | emscripten maps the socket netdev to a real WebSocket. `c2w-net --listen-ws HOST:PORT` on a machine outside the browser runs gvisor-tap-vsock and NATs all guest traffic (TCP and UDP, DHCP on 192.168.127.0/24, DNS) | **yes** | **yes**, as raw frames, end-to-end TLS intact |

`c2w-net` (`cmd/c2w-net/main.go`) has `--enable-tls`, `--ws-cert`, and `--ws-key`. It has **no
authentication and no egress filtering**. An `https://` page cannot open `ws://` to a remote host
because of mixed-content blocking, so a deployed page needs `wss://`. The Phase 3 relay adds
authentication and a default-deny egress allowlist in front of or inside `c2w-net`.

## 6. Rootfs packaging, output size, memory

- **Rootfs**: the image layers are unpacked into a directory, and `mkisofs -R` packs it together
  with c2w's busybox, init, and runc into `rootfs.bin` (ISO9660 with Rock Ridge, read-only, served
  to the guest as `/dev/vda`). All writes go to the tmpfs overlay upper, so they consume guest RAM.
- **Packaging**: with `LOAD_MODE=single`, all of `/pack` (`bzImage`, `rootfs.bin`, the BIOS ROMs,
  `vm.state`) becomes one emscripten `.data` file. `load.js` downloads it completely into the
  emscripten MEMFS before QEMU starts. `LOAD_MODE=separated` splits it into `image.data`,
  `rootfs.data`, and `bios.data`, each with its own loader.
- **Size**: upstream does not document it. It is roughly `rootfs.bin` + `bzImage` + ROMs + touched
  guest pages in `vm.state`. An Ubuntu rootfs with systemd and bpftrace (which pulls in libLLVM and
  libclang) will be several hundred MB. The QEMU `.wasm` is built with `-g`, so it carries DWARF.
  We will measure both in Phase 1 and strip debug info if needed.
- **Hosting limits**: Cloudflare Pages caps each file at 25 MiB, so `.data` (and possibly `.wasm`)
  must be chunked with a manifest. This is planned for Phase 2.
- **Memory**: the QEMU build fixes `TOTAL_MEMORY` at 3000 MiB of shared Wasm memory (wasm32, 4 GiB
  ceiling). That covers guest RAM, the 500 MB TCG translation cache (`tb-size=500`), and QEMU's
  own heap. In practice the limit is lower: emscripten's libffi glue breaks once QEMU's heap crosses 2 GiB, so guest RAM plus the TCG cache must stay at or below about 1.5 GiB (measured, GO_NO_GO.md B4).
- **Required headers**: `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (`examples/emscripten/xterm-pty.conf`), because
  pthreads need `SharedArrayBuffer`.

## 7. What this repo builds (Phase 1 and 2)

```
guest/Dockerfile ──docker build──> guest image (Ubuntu 24.04, stock kernel, systemd, BPF tools)
        │
        ▼  c2w --to-js --build-arg GUEST_MODE=host --build-arg LOAD_MODE=raw   (patched c2w)
  bundle-dev            unpack the image layers
  rootfs-amd64-host-dev /boot/vmlinuz-* -> bzImage, rootfs -> ext4 rootfs.bin (+ROOTFS_FREE_MB)
  qemu-x86_64-pack      native QEMU boots it once until c2w-handshake prints "==========",
                        migrates to vm.state, quits
  qemu-emscripten-*     QEMU-Wasm (out.js + qemu-system-x86_64.wasm), args.json
        │
        ▼  bun run web/build.ts
  dist/index.html, assets/*        the page (xterm.js + xterm-pty)
  dist/manifest.json               QEMU args + every file: size, encoding, chunk list with SHA-256
  dist/vm/<buildId>/*.part         chunks under 25 MiB (big files gzipped first)
  dist/vm/<buildId>/out.js         QEMU's emscripten ES module
  dist/_headers                    COOP/COEP for Cloudflare Pages
```

In the browser:

1. The page fetches `manifest.json`. It then fetches every chunk, from Cache Storage if a previous
   visit kept it, and checks each chunk's SHA-256. gzip files are inflated with
   `DecompressionStream` straight into one buffer per file. All-zero runs are not copied, so the
   free space of the disk image never takes real memory.
2. It writes the files into QEMU's emscripten FS under `/pack` and writes `/pack/info` for this
   session: clock, 64 random bytes, a random hostname, the terminal size, and a MAC address if a
   relay is set.
3. QEMU starts with `-incoming file:/pack/vm.state` and resumes the snapshot inside
   `c2w-session wait`, which mounts 9p `wasi1` until `info` appears. The handshake parses it with
   bash builtins and runs one `c2w-session apply` process. That process sets the clock, credits
   and reseeds the kernel RNG, writes a new `/etc/machine-id`, sets the hostname and ttyS0's window
   size, and mounts the page's FS read-only at `/mnt/host`. The handshake then releases
   `c2w-console` through a FIFO, and the console execs an interactive root bash with
   `/etc/ebpf-lab/bashrc`. Networking, if a relay is set, comes up after that.
4. `c2w-winsize` follows the browser terminal's size: the page writes `/.lab/winsize` in its FS
   on every refit, and the guest applies it to ttyS0 with `stty`, which sends SIGWINCH.

Why so few processes: after a resume QEMU's translation cache is empty, so every new guest process
pays for translating its code again (seconds each in the browser). The handshake also prewarms the
page cache before the snapshot, and the console skips getty, login and PAM for the same reason.

Every session starts from the same snapshot, so the per-session RNG reseed and machine-id matter:
without them every tab would share kernel RNG state and identity.

## 8. Getting files into the guest at runtime (preview of Phase 3)

The `wasi0` virtfs exports the **whole emscripten FS root** to the guest over virtio-9p. The page
can `FS.writeFile()` into MEMFS before or after boot, and the guest reads the file through
`/mnt/host/...` (host mode mounts it read-only there). No rebuild and no network are needed. This is the planned path for the operator's
agent package and token: the bytes come from a local file picker, live in tab memory only, and go
into a tmpfs inside the guest. They never touch the build or the deployed site.
