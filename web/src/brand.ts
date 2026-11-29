// The desktop's name. The guest hostname is derived from it (HOST_PREFIX-<6 hex>), and the guest
// image uses the same word as its default hostname (guest/rootfs/etc/hostname).
export const BRAND = "Periscope";
export const HOST_PREFIX = "periscope";
export const OS_NAME = "Ubuntu 24.04 LTS";

// The mark from docs/brand/: the head takes the text colour, the waterline the accent colour.
// LOGO_SMALL is the cut drawn on a 16-unit grid for text-sized use.
export const LOGO = `<svg viewBox="36 36 184 184" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M80 80 A44 44 0 0 1 124 36 H204 V116 H136 V164 H80 Z M142 76 A22 22 0 1 0 186 76 A22 22 0 1 0 142 76 Z"/><rect fill="var(--accent)" x="36" y="188" width="184" height="32" rx="16"/></svg>`;
export const LOGO_SMALL = `<svg viewBox="48 48 160 160" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M80 88 A40 40 0 0 1 120 48 H208 V128 H128 V160 H80 Z M144 88 A24 24 0 1 0 192 88 A24 24 0 1 0 144 88 Z"/><rect fill="var(--accent)" x="48" y="176" width="160" height="32" rx="16"/></svg>`;
