// SPDX-License-Identifier: GPL-2.0
// Hook-matrix probe: a kprobe on a stable syscall path.
#include <linux/bpf.h>
#include <bpf/bpf_helpers.h>

char LICENSE[] SEC("license") = "GPL";

SEC("kprobe/do_sys_openat2")
int lab_kprobe(void *ctx)
{
	return 0;
}
