# Landing page and interactive product tour

The ASCII animation draws matter into a black hole in light mode and ejects it from a white hole in dark mode. Switching themes preserves the animation clock and the play or pause state. The four sections below it let visitors try the notch, widget, team rankings and report controls with sample data.

## Layout and artwork

The landing page and blog use the same floating header. The tour links sit below that header. Keep the two rows clear of chapter headings and the expanded notch. Model and community menus use the same art as the widget and team previews.

The four [WebP files](assets/cosmos/) come from the [design kit](../token-horizon-design-system/README.md). The large images behind the demos load lazily. Their containers set their dimensions before images arrive. Keep controls, provider marks, data and accessible names in HTML. The screen previews work independently of their wallpaper.

## Interaction

On a tall desktop with motion enabled, scrolling moves through the pinned sections. Choosing a demo control stops automatic changes for that section. Reduced motion, short screens and phones use the same controls without pinning the preview. The notch opens a larger view on request. The report settings affect the example only.

## Routes

The worker serves the landing at `/`, including marketing query parameters.
Recognized legacy root dashboard queries (`view`, `tab`, `share`, `signin`,
`period`, `model`, `provider`, `plan`, `flat`) still serve the SPA. Existing
`?user=`, `/u/`, `/s/`, `/leaderboard.html` and `/models` handling is preserved.
Relative asset and navigation links also support the static project site.

Article links use extensionless URLs. Include each post in the blog index, sitemap and public discovery text. Use the theme and navigation assets shared with the home page.

## Verification

From the repository root, run `node scripts/test-branding-ui.mjs`, `node scripts/test-navigation-ui.mjs` and `node scripts/test-site-seo.mjs`. The static preview can be served with `python3 -m http.server 4173 --bind 127.0.0.1 --directory docs`. Worker redirects and extensionless routes require the corresponding host.
