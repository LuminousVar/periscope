# Using Periscope

Periscope is an x86_64 machine running Ubuntu 24.04 LTS with its stock kernel, emulated inside
this browser tab by QEMU compiled to WebAssembly. Nothing runs on a server: the page downloads the
machine once (about 257 MiB, kept in the browser's cache afterwards) and resumes it from a snapshot.

## What happens when the page loads

1. The page fetches the machine's files in chunks and checks each one against its SHA-256.
2. QEMU starts and resumes a snapshot taken when the image was built, so the kernel and systemd do
   not boot again.
3. The guest gets this session's settings: the clock, fresh randomness for its kernel RNG, a new
   machine-id and a new hostname (`periscope-` plus six hex digits).
4. The terminal shows a root shell, usually about 12 seconds after the page started loading.

Every reload repeats this from the same snapshot, so every reload is a new machine. Nothing you do
in the guest survives a reload.

## The terminal

The Terminal window is the guest's serial console, logged in as root. Resize the window and the
guest follows: `less`, `top` and editors redraw at the new size.

The shell starts with a short setup file instead of Ubuntu's full login profile, because every extra
process at startup costs seconds under emulation. Run `bash -l` for the stock profile.

Expect a fast prompt and slow programs. A keystroke comes back in about a tenth of a second or less, but
anything that does real work runs tens of times slower than on hardware: `bpftrace` needs about a
minute to compile and attach its first probe.

## Probes

Probes runs `guest-selftest` in the terminal and shows each check as it finishes:

| Check | What it confirms |
|---|---|
| Kernel, CPU features | x86_64, and the CPU flags agents built for x86-64-v2 need |
| Kernel options | 61 options from `kernel/required.config`, read from `/boot/config-*` |
| BTF, BPF LSM, bpffs, tracefs, BPF JIT | the runtime pieces CO-RE programs and LSM hooks rely on |
| bpftool feature probe | which BPF program types this kernel accepts |
| tracepoint, kprobe, fentry, LSM hook | a small BPF program of each kind loads and attaches |
| bpftrace, execve | a bpftrace one-liner sees an `execve` |

The commands under "Try in the terminal" are typed into the terminal exactly as shown.

## EDR agent

Installing an agent is the next phase of this project and is not available yet. The plan keeps
everything secret out of the published site:

- You choose the vendor package (.deb or .rpm) from your own disk and paste the site token or CID.
  Both stay in this tab's memory.
- They reach the guest through the machine's file share, into a tmpfs that is deleted after the
  install.
- The guest installs the package with the vendor's documented commands. Vendor binaries are never
  modified. If an agent refuses to run here, the reason is recorded, not worked around.
- An agent has to reach its vendor's cloud, which a browser tab cannot do on its own: it needs a
  relay you run (Settings, Network).

Because every reload is a new machine, every install shows up as a new host in your console. Use a
lab tenant, and decommission hosts you no longer need.

## Network

Without a relay the guest is offline. A browser cannot open raw TCP connections, so guest traffic
has to go through a relay you run: a `c2w-net` endpoint over WebSocket (`wss://`). Set it in
Settings, Network; the page restarts the machine with networking on.

## Settings

- Wallpaper: ten photos, credited on the same page and in [Credits](CREDITS.md).
- Network: the relay address.
- Terminal: font size and cursor blink.
- Storage: clears the cached machine files (the next load downloads them again) or restarts the
  machine.

## Limits

- 2 virtual CPUs and 1 GiB of memory. QEMU's WebAssembly build fails once its own memory passes
  2 GiB, which caps guest memory near this size ([details](GO_NO_GO.md)).
- The root disk lives in the tab's memory, with about 1 GiB free.
- Desktop Chrome, Edge or Firefox. The page needs cross-origin isolation; on hosts that cannot send
  the headers for it, a small service worker adds them and the page reloads once.
