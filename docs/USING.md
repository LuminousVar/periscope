# Using Periscope

Periscope is a real x86_64 machine running Ubuntu 24.04 LTS with its stock kernel. It runs inside
this tab: QEMU, compiled to WebAssembly, emulates the CPU and devices. No server runs your session.
The page downloads the machine once (about 325 MiB) and keeps it in the browser's cache.

## Starting up

The page checks every downloaded piece against a SHA-256 hash, then QEMU resumes a snapshot taken
when the image was built. The kernel and systemd don't boot again; the guest only applies this
session's settings: the clock, fresh randomness for the kernel's random number generator, a new
machine-id, and a hostname of the form `periscope-3f9a2c`. A root shell appears about 14 seconds
after the page started loading.

Each reload starts again from the same snapshot, which makes it a new machine. Anything you changed
in the guest is gone.

## Terminal

The Terminal is the machine's serial console, logged in as root. When you resize the window the
guest gets the new size, and full-screen programs such as `less` or `top` redraw.

Typing feels normal: a keystroke shows up in about 12 ms, and a short command such as `echo` answers
in about a tenth of a second. Programs that do real work are another matter. Every instruction is
translated to WebAssembly first, so expect things to run 20 to 60 times slower than on a regular
machine. `bpftrace` takes about a minute to attach its first probe.

The shell reads a short setup file instead of Ubuntu's login profile, because each extra process at
startup costs seconds here. Run `bash -l` if you want the full profile.

## Browser

The Browser window opens pages in `w3m`, a text-mode browser, in the Terminal. Type an address or
pick a shortcut; the shortcuts are sites that read well as text, such as DuckDuckGo Lite and
Wikipedia's mobile pages. In w3m, `U` opens another address, Tab moves between links, Enter follows
one, `B` goes back and `q` then `y` quits.

For pages with pictures and layout there's NetSurf, a graphical browser, in the Display window
described below. w3m is the faster of the two: it shows a page in a few seconds.

Browsing needs a relay, described below.

## Display

The Display window shows the machine's screen, QEMU's VGA card at 1024×768. It opens on NetSurf, a
small graphical browser with its own HTML and CSS engine, running on X. Click the screen to use it
with the mouse and keyboard. The two buttons above the screen switch between NetSurf and a text
console on tty1 that's logged in as root (they send Ctrl+Alt+F7 and Ctrl+Alt+F1, which your own
desktop would otherwise catch).

NetSurf is slow here, because it lays out and draws every page on the emulated CPU. Measured in
headless Chromium through a relay, from the click to a finished page:

| Page | Time |
|---|---|
| text.npr.org | 15 to 20 s |
| a DuckDuckGo Lite search | 20 to 30 s |
| lite.cnn.com | 20 to 30 s |
| news.ycombinator.com | 30 to 45 s |
| Wikipedia's main page | more than 2 minutes |

Fetching the same pages with `curl` in the guest takes 2 to 3 seconds, so nearly all of that time is
NetSurf's own work. The "Done (8.6s)" NetSurf shows in its status bar uses the guest's clock, which
falls behind while the machine is busy, and reads well under the real time. JavaScript is off in
NetSurf, and turning it on rarely helps a page that depends on it (see
[JavaScript in NetSurf](../README.md#javascript-in-netsurf)). Wikipedia's main page was still
loading after 2 minutes with JavaScript off and with it on.

If you close NetSurf it starts again by itself and is back within a minute.

Keys are sent by their position on the keyboard, so the guest reads them with a US layout, whatever
layout your computer uses. Shortcuts your browser keeps for itself, such as Ctrl+W, don't reach the
guest. X draws no pointer of its own: the pointer you see is your browser's.

While the window is closed, QEMU looks at the screen every 3 seconds instead of every 30 ms, so a
closed Display costs next to nothing.

## Connecting to the internet

A browser tab can't open raw network connections, so the guest is offline until you give it a relay:
a small service you run on a server you control, which carries the guest's traffic over a WebSocket.
[Setting up the relay](RELAY.md) takes a few minutes on a Linux server with Podman.

Once it runs, paste its address (`wss://your-relay/?token=...`) into Settings > Network and choose
Save and restart. The guest gets an address over DHCP when the shell starts. To check:

```bash
ip -4 addr show eth0
curl -sI https://example.com | head -1
```

## Probes

Probes runs `guest-selftest` in the Terminal and shows each check as it finishes:

| Check | What passing means |
|---|---|
| Kernel, CPU features | x86_64, with the SSE4.2 and POPCNT that x86-64-v2 binaries assume |
| Kernel options | all 61 options in `kernel/required.config` are in `/boot/config-*` |
| BTF, BPF LSM, bpffs, tracefs, BPF JIT | the pieces CO-RE programs and LSM hooks rely on are present and active |
| bpftool feature probe | which BPF program types the kernel accepts (31 of 32 here) |
| tracepoint, kprobe, fentry, LSM hook | a small BPF program of each kind loads and attaches |
| bpftrace, execve | a bpftrace one-liner sees a process start |

The commands under "Try in the terminal" are typed in exactly as shown.

## EDR agent

Installing an endpoint agent from the page isn't built yet. The plan keeps every secret out of the
published site. You'll pick the vendor's package from your own disk and paste the enrollment token;
both stay in the tab's memory and reach the guest through the machine's file share, into a temporary
in-memory folder that's deleted after the install. The package is installed with the vendor's own
commands and never modified. If an agent refuses to run here, the reason gets recorded and that's
where it stops.

Two things to know before you try. The agent needs the relay to reach its vendor's cloud. And because
every reload is a new machine, every install shows up as a new host in your console. Use a test
tenant and remove hosts you're done with.

## Settings

Wallpaper has ten photos, with the photographer shown under the grid. Network holds the relay
address. Terminal sets the font size and cursor blink. Storage shows how much the cached machine
takes and can clear it (the next visit downloads it again) or restart the machine.

## Limits

- One virtual CPU and 1 GiB of memory. QEMU's WebAssembly build breaks once its own memory use passes
  2 GiB, which puts the ceiling close to this size, and a second CPU made the snapshot unreliable.
- The disk lives in the tab's memory and has about 1 GiB free.
- Use a desktop Chrome, Edge or Firefox.
