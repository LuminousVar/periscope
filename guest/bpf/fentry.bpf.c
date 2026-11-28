// SPDX-License-Identifier: GPL-2.0
// Hook-matrix probe: fentry, which needs BTF, the BPF JIT and a BPF trampoline.
#include <linux/bpf.h>
#include <bpf/bpf_helpers.h>

char LICENSE[] SEC("license") = "GPL";

SEC("fentry/do_sys_openat2")
int lab_fentry(unsigned long long *ctx)
{
	return 0;
}
