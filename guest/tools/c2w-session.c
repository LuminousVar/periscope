// SPDX-License-Identifier: MIT
// c2w-session: the per-session work of c2w-handshake done with plain syscalls, in one process.
//
// After a browser session resumes the build-time snapshot, QEMU's translation cache is empty, so
// every new process the guest starts costs seconds. This helper replaces mount, date, hostname,
// stty and the RNG/machine-id steps, which used to be one process each.
//
//   c2w-session wait
//       Mount 9p tag "wasi1" at /mnt/wasi1 every 0.5 s until /mnt/wasi1/info exists. The mount
//       is dropped between tries: QEMU's 9p device blocks migration while mounted, and the
//       build-time snapshot is taken during this loop.
//   c2w-session apply [--time SECS] [--rng HEX] [--hostname NAME] [--winsize COLS ROWS] [--host-share]
//       In this order: set the clock; credit HEX to the kernel RNG and reseed the CRNG; write a
//       new /etc/machine-id; set the hostname (and /etc/hostname); set ttyS0's window size;
//       mount 9p tag "wasi0" read-only at /mnt/host. Prints one line per step.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/random.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mount.h>
#include <sys/random.h>
#include <sys/stat.h>
#include <termios.h>
#include <time.h>
#include <unistd.h>

static const char *P9_OPTS = "trans=virtio,version=9p2000.L";

static int nibble(char c)
{
	if (c >= '0' && c <= '9') return c - '0';
	if (c >= 'a' && c <= 'f') return c - 'a' + 10;
	if (c >= 'A' && c <= 'F') return c - 'A' + 10;
	return -1;
}

static int write_file(const char *path, const char *data)
{
	int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
	if (fd < 0) return -1;
	size_t n = strlen(data);
	ssize_t w = write(fd, data, n);
	close(fd);
	return w == (ssize_t)n ? 0 : -1;
}

static int do_wait(void)
{
	mkdir("/mnt/wasi1", 0755);
	const struct timespec half = { 0, 500 * 1000 * 1000 };
	for (;;) {
		nanosleep(&half, NULL);
		if (mount("wasi1", "/mnt/wasi1", "9p", 0, P9_OPTS) != 0) continue;
		if (access("/mnt/wasi1/info", R_OK) == 0) return 0;
		umount("/mnt/wasi1");
	}
}

static void step(const char *what, int rc)
{
	if (rc == 0) printf("%s\n", what);
	else printf("%s failed: %s\n", what, strerror(errno));
}

static int reseed(const char *hex)
{
	size_t len = strlen(hex);
	if (len == 0 || len % 2 || len / 2 > 512) { errno = EINVAL; return -1; }
	size_t n = len / 2;
	struct rand_pool_info *p = calloc(1, sizeof(*p) + n);
	if (!p) return -1;
	unsigned char *buf = (unsigned char *)p->buf;
	for (size_t i = 0; i < n; i++) {
		int hi = nibble(hex[2 * i]), lo = nibble(hex[2 * i + 1]);
		if (hi < 0 || lo < 0) { free(p); errno = EINVAL; return -1; }
		buf[i] = (unsigned char)(hi << 4 | lo);
	}
	p->entropy_count = (int)(n * 8);
	p->buf_size = (int)n;
	int fd = open("/dev/urandom", O_WRONLY | O_CLOEXEC);
	int rc = -1;
	if (fd >= 0 && ioctl(fd, RNDADDENTROPY, p) == 0 && ioctl(fd, RNDRESEEDCRNG) == 0) rc = 0;
	if (fd >= 0) close(fd);
	free(p);
	return rc;
}

static int machine_id(void)
{
	unsigned char b[16];
	if (getrandom(b, sizeof b, 0) != (ssize_t)sizeof b) return -1;
	char hex[34];
	for (int i = 0; i < 16; i++) snprintf(hex + 2 * i, 3, "%02x", b[i]);
	hex[32] = '\n';
	hex[33] = 0;
	return write_file("/etc/machine-id", hex);
}

static int set_hostname(const char *name)
{
	size_t n = strlen(name);
	if (n == 0 || n > 63) { errno = EINVAL; return -1; }
	for (size_t i = 0; i < n; i++) {
		char c = name[i];
		if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || (c == '-' && i > 0))) { errno = EINVAL; return -1; }
	}
	if (sethostname(name, n) != 0) return -1;
	char line[80];
	snprintf(line, sizeof line, "%s\n", name);
	return write_file("/etc/hostname", line);
}

static int set_winsize(const char *cols, const char *rows)
{
	struct winsize ws = { 0 };
	ws.ws_col = (unsigned short)atoi(cols);
	ws.ws_row = (unsigned short)atoi(rows);
	if (ws.ws_col < 10 || ws.ws_row < 4 || ws.ws_col > 999 || ws.ws_row > 999) { errno = EINVAL; return -1; }
	int fd = open("/dev/ttyS0", O_RDWR | O_NOCTTY | O_CLOEXEC);
	if (fd < 0) return -1;
	int rc = ioctl(fd, TIOCSWINSZ, &ws);
	close(fd);
	return rc;
}

int main(int argc, char **argv)
{
	setvbuf(stdout, NULL, _IOLBF, 0);
	if (argc >= 2 && strcmp(argv[1], "wait") == 0) return do_wait();
	if (argc < 2 || strcmp(argv[1], "apply") != 0) {
		fprintf(stderr, "usage: c2w-session wait | apply [--time S] [--rng HEX] [--hostname N] [--winsize C R] [--host-share]\n");
		return 2;
	}
	const char *t = NULL, *rng = NULL, *host = NULL, *cols = NULL, *rows = NULL;
	int share = 0;
	for (int i = 2; i < argc; i++) {
		if (!strcmp(argv[i], "--time") && i + 1 < argc) t = argv[++i];
		else if (!strcmp(argv[i], "--rng") && i + 1 < argc) rng = argv[++i];
		else if (!strcmp(argv[i], "--hostname") && i + 1 < argc) host = argv[++i];
		else if (!strcmp(argv[i], "--winsize") && i + 2 < argc) { cols = argv[++i]; rows = argv[++i]; }
		else if (!strcmp(argv[i], "--host-share")) share = 1;
		else { fprintf(stderr, "c2w-session: unknown argument %s\n", argv[i]); return 2; }
	}
	if (t) {
		struct timespec ts = { .tv_sec = (time_t)strtoll(t, NULL, 10), .tv_nsec = 0 };
		step("clock set", ts.tv_sec > 0 ? clock_settime(CLOCK_REALTIME, &ts) : (errno = EINVAL, -1));
	}
	if (rng) step("rng reseeded", reseed(rng));
	else printf("no rng bytes: the kernel RNG keeps the snapshot state\n");
	step("machine-id regenerated", machine_id());
	if (host) step("hostname set", set_hostname(host));
	if (cols) step("winsize set", set_winsize(cols, rows));
	if (share) {
		mkdir("/mnt/host", 0755);
		step("host share mounted", mount("wasi0", "/mnt/host", "9p", MS_RDONLY, P9_OPTS));
	}
	return 0;
}
