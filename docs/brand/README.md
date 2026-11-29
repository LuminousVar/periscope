# Periscope logo

A periscope head looking out above the waterline.

## Files

| File | Use it on |
|---|---|
| `periscope-lockup.svg` | light backgrounds |
| `periscope-lockup-dark.svg` | dark backgrounds |
| `periscope-lockup-black.svg` | one-colour print |
| `periscope-symbol.svg` | light backgrounds, where the name is already shown |
| `periscope-symbol-dark.svg` | dark backgrounds |
| `periscope-symbol-black.svg`, `periscope-symbol-white.svg` | one colour |
| `favicon.svg` | tabs and app icons; redrawn on a 16 px grid |

The page carries its own copies of the mark in `web/src/brand.ts` and of the favicon in
`web/index.html`. Change them together with these files.

## Colours

| Name | Hex | Used for |
|---|---|---|
| Ink | `#10151f` | head and name on light backgrounds |
| Blue | `#3d6fe0` | waterline on light backgrounds |
| Paper | `#e8ebf0` | head and name on dark backgrounds |
| Sky | `#6fa0ff` | waterline on dark backgrounds |
| Tile | `#243a7a` | favicon background |

## Rules

- Keep clear space around the logo of at least the height of the waterline bar.
- Show the symbol at 24 px or larger. Below that, use `favicon.svg`.
- Show the lockup at 24 px high or larger.
- Don't stretch, rotate, outline or recolour the parts, and don't retype the name: the letters in
  the lockup are paths.

The name is set in Adwaita Sans, weight 600 (SIL Open Font License 1.1).
