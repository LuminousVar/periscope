# Evaluation: pithings/unkernel as the guest kernel

Asked on 2026-11-28: use https://github.com/pithings/unkernel as the kernel and adapt it for the
CrowdStrike/SentinelOne lab. Read at commit `bc6e5ba6a06f6fd729a240d8774ec84c8e8dca66`
(2026-11-27, tags `v0.2.0-2611xx`).

## What unkernel is

Linux 7.3.4 plus 56 patches, built as a new architecture `arch/wasm` and compiled straight to
WebAssembly. The kernel runs as native Wasm. User programs are **aarch64** binaries run by kwemu,
an aarch64 CPU written in Zig and linked into the kernel. It boots in under a second and its
syscalls run at close to native speed. It is a far faster "Linux in a browser" than a
whole-machine emulator like c2w's QEMU-Wasm.

## Why it does not fit this lab

| Need | unkernel at `bc6e5ba` | Source |
|---|---|---|
| eBPF syscall | `BPF_SYSCALL` off (measured as +903 KB when turned on) | `.agents/kernel/config.md` |
| kprobes, ftrace, fentry/fexit, BPF trampolines, BPF JIT | the arch selects none of `HAVE_KPROBES`, `HAVE_FUNCTION_TRACER`, `HAVE_DYNAMIC_FTRACE`, `HAVE_EBPF_JIT`. Kernel code is immutable Wasm, so there is nothing to patch an int3 or a call into | `kernel/patches/linux/0016-*.patch` (arch Kconfig) |
| perf events (needed by tracepoint and kprobe BPF programs and by bpftrace) | `HAVE_PERF_EVENTS` not selected | same |
| BPF LSM | needs `BPF_JIT` and trampolines, so it is unavailable | same |
| audit syscall hooks, kallsyms, modules, netfilter, IPv6, keys | off, or no arch support | `.agents/kernel/config.md` |
| x86_64 user space (the agent packages we planned for) | aarch64 only. x86 runs only through box64 or qemu-user inside the guest | `.agents/x64.md` |
| A vendor-supported kernel | 7.3 on `arch/wasm` (`uname -m` reports aarch64) is in no vendor matrix. Falcon's documented rule is "uses eBPF by default, but falls back to kernel mode on unsupported kernel versions" | CS-HELM, see AGENT_REQUIREMENTS.md |

Making it fit would mean porting Linux's tracing and BPF-JIT machinery to an architecture whose
kernel text cannot be patched at runtime. That is a kernel research project, not a config change.
Even then, the agents would see an unknown kernel on an unknown platform.

## Decision

The lab keeps c2w with QEMU-Wasm and boots the **stock Ubuntu 24.04 kernel**. It emulates the
whole x86_64 machine, so it is slower, but it is a real x86_64 Linux with every hook type the
agents use. The local test on 2026-11-28 (native QEMU TCG, same command line as the browser) passed
all 13 selftest items, including tracepoint, kprobe, fentry and LSM attach.

unkernel stays interesting for two things outside this lab's goal: a fast general-purpose Linux
shell page, and a future comparison point if it ever gains perf events and a BPF JIT.
