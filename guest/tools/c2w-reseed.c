// SPDX-License-Identifier: MIT
// c2w-reseed HEX: credit the bytes in HEX to the kernel RNG and reseed the CRNG right away.
// Every browser session resumes from the same snapshot, so its kernel RNG state is shared until
// fresh entropy from the page (crypto.getRandomValues) is mixed in. A C helper instead of perl
// because perl's startup alone takes seconds under emulation.
#include <fcntl.h>
#include <linux/random.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

static int nibble(char c)
{
	if (c >= '0' && c <= '9') return c - '0';
	if (c >= 'a' && c <= 'f') return c - 'a' + 10;
	if (c >= 'A' && c <= 'F') return c - 'A' + 10;
	return -1;
}

int main(int argc, char **argv)
{
	if (argc != 2) {
		fprintf(stderr, "usage: c2w-reseed HEX\n");
		return 2;
	}
	size_t len = strlen(argv[1]);
	if (len == 0 || len % 2 != 0 || len / 2 > 512) {
		fprintf(stderr, "c2w-reseed: need an even number of hex digits, at most 1024\n");
		return 2;
	}
	size_t n = len / 2;
	struct rand_pool_info *p = calloc(1, sizeof(*p) + n);
	if (!p) return 1;
	unsigned char *buf = (unsigned char *)p->buf;
	for (size_t i = 0; i < n; i++) {
		int hi = nibble(argv[1][2 * i]), lo = nibble(argv[1][2 * i + 1]);
		if (hi < 0 || lo < 0) {
			fprintf(stderr, "c2w-reseed: not a hex digit\n");
			return 2;
		}
		buf[i] = (unsigned char)(hi << 4 | lo);
	}
	p->entropy_count = (int)(n * 8);
	p->buf_size = (int)n;

	int fd = open("/dev/urandom", O_WRONLY);
	if (fd < 0) { perror("c2w-reseed: /dev/urandom"); return 1; }
	if (ioctl(fd, RNDADDENTROPY, p) < 0) { perror("c2w-reseed: RNDADDENTROPY"); return 1; }
	if (ioctl(fd, RNDRESEEDCRNG) < 0) { perror("c2w-reseed: RNDRESEEDCRNG"); return 1; }
	close(fd);
	free(p);
	return 0;
}
