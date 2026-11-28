// SPDX-License-Identifier: GPL-2.0
// Hook-matrix probe: a static tracepoint. Does nothing; loading and attaching is the test.
#include <linux/bpf.h>
#include <bpf/bpf_helpers.h>

char LICENSE[] SEC("license") = "GPL";

SEC("tracepoint/syscalls/sys_enter_execve")
int lab_tracepoint(void *ctx)
{
	return 0;
}
