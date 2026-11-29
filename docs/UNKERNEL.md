# Why not unkernel

[unkernel](https://github.com/pithings/unkernel) was suggested as the kernel for this project, and we
read its source at commit `bc6e5ba6a06f6fd729a240d8774ec84c8e8dca66` (2026-11-27) before deciding.

unkernel builds Linux 7.3 as a new architecture, `arch/wasm`, compiled straight to WebAssembly. The
kernel runs as native WebAssembly and user programs are aarch64 binaries, run by kwemu, an aarch64 CPU
emulator linked into the kernel. Syscalls cost close to what they cost natively and the shell starts
in under a second. As a Linux shell in a browser, it's much faster than emulating a whole PC the way
QEMU does.

It doesn't fit Periscope, because endpoint agents attach their programs to kernel hooks that
`arch/wasm` doesn't have:

| Periscope needs | unkernel at `bc6e5ba` |
|---|---|
| the `bpf()` syscall | `BPF_SYSCALL` is off (their notes measure it at +903 KB when turned on) |
| kprobes, ftrace, fentry/fexit, BPF trampolines, the BPF JIT | `arch/wasm` selects none of `HAVE_KPROBES`, `HAVE_FUNCTION_TRACER` or `HAVE_DYNAMIC_FTRACE`, and has no BPF JIT. The kernel's code is WebAssembly, which can't be patched at runtime the way these features patch x86 code |
| perf events, which tracepoint and kprobe programs and bpftrace use | `HAVE_PERF_EVENTS` isn't selected |
| BPF LSM | depends on the JIT and trampolines |
| x86_64 programs | user space is aarch64 only; x86 binaries run through box64 or qemu-user inside the guest |
| a kernel agents recognize | Linux 7.3 on `arch/wasm`, reporting `aarch64`, matches no distribution's kernel |

Adding those would mean porting Linux's tracing and BPF JIT to an architecture whose kernel code
can't change at runtime. That's a kernel research project, not a configuration change.

So Periscope emulates a full x86_64 PC with QEMU and boots Ubuntu's stock kernel. It's slower, and the
guest gets every hook type: the local tests load and attach tracepoint, kprobe, fentry and LSM
programs.
