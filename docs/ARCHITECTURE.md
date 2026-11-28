# Architecture

Periscope is built in three stages: a container image with the guest system, a patched
container2wasm (c2w) that turns the image into a QEMU machine compiled to WebAssembly, and a static
page that downloads the machine and runs it. This document follows that order and ends with the
limits we measured.

Upstream references are to container2wasm tag `v0.8.5`, commit `087c313479d51cdf255e4f28ded6ae7d8141297b`,
the commit the `c2w/` submodule is pinned to.

## The guest image

`guest/Dockerfile` builds Ubuntu 24.04 with the distribution's own kernel package,
`linux-image-6.8.0-151-generic`, unmodified. That kernel already ships with BTF, the BPF JIT, BPF LSM
support, ftrace, kprobes, audit and fanotify. The only change at boot is the kernel command line,
which adds `bpf` to the active security modules (`lsm=landlock,lockdown,yama,integrity,apparmor,bpf`).

All packages come from one Ubuntu archive snapshot (`snapshot.ubuntu.com`, 2026-11-28), so a rebuild
installs the same versions. The image adds systemd, bpftool (`linux-tools` for the same kernel),
bpftrace, libbpf-tools, the w3m text browser, and a few small things of our own:

| Piece | What it does |
|---|---|
| `kernel/required.config` + `verify-config.sh` | 61 kernel options the image must have; the build stops if one is missing |
| `guest/bpf/*.bpf.c` | four do-nothing BPF programs (tracepoint, kprobe, fentry, LSM) the selftest loads and attaches |
| `guest/tools/c2w-session.c` | per-session setup with plain syscalls (see "Resume" below) |
| `c2w-handshake`, `c2w-console`, `c2w-winsize` | systemd units for the boot handshake, the console shell, and terminal-size sync |
| `scripts/guest-selftest.sh` | the 13 checks the Probes window shows |

## How c2w is patched

c2w normally boots its own small kernel and runs the image as a container under runc. That doesn't
work here: an endpoint agent needs to be the real system, with root in the initial namespaces and
systemd as PID 1. `patches/0001` adds a host mode instead, plus a few build changes:

| Change | Why |
|---|---|
| `GUEST_MODE=host` | the image's own `/boot/vmlinuz-*` is the kernel and its root filesystem becomes an ext4 disk (`/dev/vda`, 1 GiB free); no runc, no c2w init |
| `args-x86_64-host.json.template` | QEMU flags for host mode: `-cpu max`, one vCPU, `virtio-rng`, the kernel command line above |
| `LOAD_MODE=raw` | outputs the machine's files as they are, so the page can download and verify them itself |
| split build stages | the QEMU toolchains don't depend on the guest, so CI caches them separately |
| no `-g` in the WebAssembly build | QEMU's `.wasm` shrinks to 11 MB |
| memory guard | refuses `VM_MEMORY_SIZE_MB + TB_SIZE` above 1536 MiB (see "Limits") |
| pinned base images, no `npm` | every base image by digest; `emscripten-pty.js` comes from a checksummed tarball |

`patches/0002` adds what the Display window needs: a VGA card and a virtio tablet in the QEMU flags,
`vga=0x344` on the kernel command line, the QEMU patch from `patches/qemu/` applied right after c2w
clones QEMU, and `HEAPU8` exported to the page. Native QEMU (which takes the snapshot) and QEMU-Wasm
build from that same patched source.

`scripts/apply-patches.sh` checks that the submodule sits at the pinned commit, resets its working
tree, applies the patches in order, and copies the QEMU patches into c2w's build context.

## The snapshot

The c2w build boots the machine once in native QEMU. When `c2w-handshake` prints a marker on the
serial console, the build saves a migration snapshot (`vm.state`) and stops QEMU. Before printing the
marker, the handshake does two things that shape every later session:

1. It fills free memory with zeros and frees it again. QEMU stores zero pages as flags, so the
   snapshot of a 1 GiB machine is about 170 MB.
2. It reads the files the first commands need (bash, the selftest, bpftool, their libraries) into the
   page cache, so they're already in memory when a session resumes.

The console shell is started before the snapshot too. It waits on a FIFO until a session releases
it, so exec, dynamic linking and bash's startup have already happened by the time a browser resumes
the machine.

## The page

`web/build.ts` turns c2w's output into `dist/`. Big files are gzipped, everything is split into chunks
under 25 MiB (the Cloudflare Pages limit) and listed in `manifest.json` with a SHA-256 for each chunk.
The chunks live under `vm/<build id>/`, where the build id is derived from the content, so they can be
cached forever.

When the page opens:

1. It fetches `manifest.json`, then each chunk, taking it from Cache Storage if an earlier visit kept
   it. A chunk whose hash doesn't match is refused.
2. `DecompressionStream` inflates the gzipped files into one buffer each. Runs of zeros aren't copied,
   so the disk image's free space never takes real memory.
3. The files go into QEMU's in-memory file system under `/pack`, along with `/pack/info`: the clock,
   64 random bytes from `crypto.getRandomValues`, a hostname, the terminal size, and a MAC address if
   a relay is set.
4. QEMU starts with `-incoming file:/pack/vm.state` and resumes the snapshot.

## Resume

After a resume, QEMU's translation cache is empty, so every process the guest starts pays to have its
code translated again. That costs seconds per process in the browser, which is why the resume path
starts as few as it can:

1. `c2w-session wait` has been retrying a 9p mount of the page's `/pack` every half second. It finds
   `info` and returns.
2. The handshake parses `info` with bash builtins and runs one `c2w-session apply`, which sets the
   clock, credits the random bytes to the kernel's RNG and reseeds it, writes a new
   `/etc/machine-id`, sets the hostname and the console's window size, and mounts the page's file
   system read-only at `/mnt/host`.
3. The handshake writes to the FIFO. The waiting shell reads the session's hostname and environment
   and prints its first prompt. Its window-title escape tells the page the shell is ready.
4. If a relay is set, the handshake brings up `eth0` with the session's MAC address and starts DHCP
   while you're already typing.

Every session resumes the same snapshot, so the reseed and the new machine-id in step 2 matter.
Without them, every tab would share the kernel's random state and the machine's identity.

`c2w-winsize` keeps the console size in step with the browser terminal. The page writes
`cols rows` to `/.lab/winsize` on every resize; the guest sees it through `/mnt/host` and runs `stty`,
which makes the kernel send `SIGWINCH`.

## Networking

QEMU's network card is connected to a WebSocket. With a relay, that WebSocket goes to `c2w-net`,
which runs a user-space network stack (gvisor-tap-vsock) and makes the guest's connections from the
relay's server. See [RELAY.md](RELAY.md).

c2w also has a mode that needs no server: a network stack in the page that forwards HTTP through the
browser's `fetch()`. Periscope doesn't offer it. It can only carry HTTP and HTTPS, websites have to
allow cross-origin requests, and it decrypts HTTPS with its own certificate, which software that
checks certificates will refuse.

## Display

c2w builds QEMU-Wasm without any display backend, so `patches/qemu/0001-ui-web-display.patch` adds
one, `ui/web-display.c`. It never calls into the page. QEMU runs in web workers, and the page's main
thread can read and write the WebAssembly memory directly, so the backend keeps one block of memory
that both sides use:

- QEMU writes where the screen's pixels are (the VGA memory itself, 1024×768 at 32 bits) and the
  rectangle that changed since the page last drew. A sequence number that is odd while QEMU writes
  tells the page when the values belong together.
- The page writes keyboard and mouse events into a ring of 256 entries. QEMU takes them at its next
  screen refresh.

The page finds the block through an exported function, `_qemu_web_display()`, and copies the
changed rectangle into a canvas, swapping QEMU's `x8r8g8b8` bytes into the canvas's RGBA order. It
asks QEMU to refresh every 30 ms while the Display window is visible and every 3 seconds otherwise.

Every pointer and button event gets its own input frame (`SYN`). Before that, a press and release
that arrived within one 30 ms refresh shared a frame, and the guest saw only the final state, so
quick clicks were lost.

In the guest, `vga=0x344` makes the kernel ask the VGA BIOS for a 1024×768×32 VESA mode while it
boots, and `consoleblank=0` keeps the console from blanking. `simpledrm` turns the mode into a
framebuffer. fbcon draws tty1 on it, where a getty logs root in. On vt7, `periscope-x.service` runs
Xorg (the modesetting driver without acceleration, GLX off, `-nocursor`, no blanking), the Matchbox
window manager without title bars, and NetSurf, restarted if it exits. All of it starts before the
snapshot: the handshake waits for the tty1 shell and for NetSurf to go idle before it prints the
marker, so a session resumes with NetSurf already drawn. X admits root's clients by user id
(`xhost +si:localuser:root`), because the auth cookie names the hostname, and that changes on every
resume.

Nothing in the guest uses OpenGL, so a dpkg exclude keeps Mesa's drivers and LLVM, which the X
server's packages depend on, out of the image. That cuts the X and NetSurf layer from 348 MB to
about 180 MB.

Measured the same way as below:

| | Before the display | With X and NetSurf |
|---|---|---|
| download | 262 MiB | 326 MiB |
| `vm.state` | 170 MB | 241 MB |
| guest memory in use after resume | | 195 MB of 960 (Xorg 18 MB, NetSurf 52 MB) |
| shell ready | 13 to 15 s | 13 s |
| screen shown after opening the window | | 0.5 s |

A keystroke in the Terminal showed up in a median 12 ms in runs with and without the display. Page
load times in NetSurf are in [USING.md](USING.md#display).

## Cross-origin isolation

QEMU's threads need `SharedArrayBuffer`, which browsers only allow on a cross-origin isolated page:
the response headers must include `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp`. `_headers` sets them on Cloudflare Pages and
`web/serve.ts` sets them locally. On hosts that can't set headers, `web/public/coi-sw.js` adds them
from a service worker, which takes effect after one reload.

## Limits

**Memory.** QEMU-Wasm calls each instruction helper through emscripten's libffi glue, which does
pointer arithmetic with signed shifts (`HEAPU64[(arg_ptr>>3)+0>>>0]`). c2w reserves 3000 MiB of
WebAssembly memory. With 1.5 GiB of guest RAM, QEMU's heap and thread stacks land above 2 GiB, those
addresses turn negative, and helpers get wrong arguments: first corrupted ext4 checksums, then a
crash (`TypeError: Cannot convert undefined to a BigInt`). Upstream c2w defaults to 128 MiB of guest
RAM and never gets there. Periscope uses 1024 MiB of RAM and a 256 MiB translation cache, and the
patch refuses anything above 1536 MiB combined.

**CPUs.** Periscope runs one virtual CPU. One two-CPU build panicked on every load: right after the
resume, the second CPU's idle task was running `do_select` inside a timer interrupt and faulted at
address `0xb`, so that CPU's saved state came back wrong. Earlier two-CPU builds had loaded fine, and
we haven't found the cause in QEMU-Wasm's snapshot code. The same image built with one CPU has loaded
correctly in every test since, and the selftest takes as long as it did with two.

**Speed.** Measured in headless Chromium on the build machine, files served from localhost, times
from page load:

| Step | Time |
|---|---|
| snapshot resumed | 5 s |
| shell ready | 13 to 15 s |
| `eth0` has an address from the relay | within 15 s of the shell |
| keystroke shown in the terminal | median 12 ms |
| `echo` command, Enter to output | median 100 to 150 ms |
| full selftest | about 6 minutes (10 s under native QEMU) |

The time to a shell went from 50 s to about 14 s by removing processes from the resume path: no
getty, login or PAM, one C helper instead of several tools, and the shell started before the
snapshot.

**Clock.** The guest's clock falls behind while the guest is busy. During one selftest it counted
180 seconds while 360 passed in the browser. The page sets the clock again at every resume, but
timestamps taken inside a long-running session drift.

## Where things are

| Path | Contents |
|---|---|
| `patches/000*.patch` | all changes to c2w |
| `patches/qemu/` | changes to QEMU-Wasm (the web display) |
| `guest/rootfs/usr/local/libexec/c2w-*` | handshake, console, window-size scripts |
| `guest/tools/c2w-session.c` | the resume helper |
| `web/src/vm.ts`, `web/src/loader.ts` | download, verification, QEMU start |
| `web/src/desktop/` | window manager, top bar, dock |
| `web/src/apps/` | Terminal, Browser, Display, Probes, EDR Agent, Documentation, Settings, System |
| `relay/` | the network relay |
