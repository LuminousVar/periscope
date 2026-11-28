// SPDX-License-Identifier: GPL-2.0
// Hook-matrix probe: a BPF LSM program. Needs CONFIG_BPF_LSM and "bpf" in the active LSM list.
// Returns 0, so it never denies anything.
#include <linux/bpf.h>
#include <bpf/bpf_helpers.h>

char LICENSE[] SEC("license") = "GPL";

SEC("lsm/file_open")
int lab_lsm(unsigned long long *ctx)
{
	return 0;
}
