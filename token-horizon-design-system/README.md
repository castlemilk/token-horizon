# Token Horizon design system

Open [the manual](index.html) in a browser. It works offline. Use the theme button to inspect both palettes. Choose an image or icon to open its file. When served over HTTP, the same links download the files. The ZIP also contains the originals. [The specification](DESIGN_SYSTEM.md) explains placement, typography, consent, motion and account states.

## December 2026 artwork

The five original illustrations and the icon sketch sheet were generated with the built-in imagegen tool. The nine new editable symbols were drawn in SVG from that study. The five existing article covers were made with Canvas and are included as WebP files.

| Original | Prompt | Use |
| --- | --- | --- |
| [Lunar dawn](assets/cosmos/lunar-dawn.png) | [Prompt](prompts/lunar-dawn.txt) | Notch wallpaper |
| [Rings](assets/cosmos/rings.png) | [Prompt](prompts/rings.txt) | Model navigation and widget |
| [Cluster](assets/cosmos/cluster.png) | [Prompt](prompts/cluster.txt) | Community navigation and teams |
| [Lunar limb](assets/cosmos/workspace-limb.png) | [Prompt](prompts/workspace-limb.txt) | Workspace and profile headers |
| [Totality](assets/cosmos/totality.png) | [Prompt](prompts/totality.txt) | Usage report and manual cover |
| [Symbol study](concepts/07-cosmos-glyphs.png) | [Prompt](prompts/glyphs.txt) | [Nine astronomical symbols](index.html#icons) |

## Files for implementation

- [Search 51 icons](index.html#icons), [download the icon pack](assets/icons.zip) or open the [SVG sources](assets/icons/).
- Eclipse marks at [16](assets/mark-16.svg), [24](assets/mark-24.svg) and [64](assets/mark-64.svg) pixels.
- [CSS tokens](tokens.css), [JSON tokens](tokens.json), [measured contrast](contrast.json) and [licensed fonts](fonts/).
- [Team toolbar](index.html#icon-actions), [component sources](components/) and [usage and motion examples](index.html#components).
- [File hashes and provenance](manifest.json) and [verification notes](VERIFICATION.md).

## Refresh the kit

Run `python3 scripts/package-design-system.py` from the repository root. The script reads the web theme, copies the shared toolbar and article covers, exports the navigation icons, builds the site sprite and icon ZIP, updates the tour glyphs and checks the contrast pairs. It also rebuilds the manifest and the standalone ZIP. Add `--site` to prepare the [online manual](https://token-horizon.dev/design/) and downloads in `docs/design/`. Only tracked files can be published. The site uses WebP copies of the five PNGs. Regenerate each from the repository root when the master changes.

```sh
for image in lunar-dawn rings cluster totality; do
  cwebp -q 85 "token-horizon-design-system/assets/cosmos/$image.png" -o "docs/assets/cosmos/$image.webp"
done
cwebp -q 91 token-horizon-design-system/assets/cosmos/workspace-limb.png -o docs/assets/cosmos/workspace-limb.webp
```

## September archive

Earlier studies include the [direction](concepts/01-direction.png), [surfaces](concepts/02-surfaces.png), [lettering](concepts/03-identity.png), [event horizon](assets/event-horizon.png), [connection](concepts/05-connection.png) and [workspace](concepts/06-workspace.png). The manifest records their original prompts. Use the live specimens for current colors and controls.
