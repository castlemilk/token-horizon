# Landing page and interactive product tour

The ASCII animation draws matter into a black hole in dark mode and ejects it from a white hole in light mode. Switching themes preserves the animation clock and the play or pause state. The four sections below it let visitors try the notch, widget, team rankings and report controls with sample data.

## Motion

Dark mode shows a black shadow and a lensed accretion disk. Light mode skips the disk. The white hole is [a theoretical time reversal](https://www.damtp.cam.ac.uk/user/hsr1000/black_holes_lectures_2020.pdf#page=33). We chose a spherical outflow of freely moving particles with zero angular momentum and just enough energy to escape.

In units of the horizon radius and its light-crossing time, the [outgoing radial equation](https://dash.harvard.edu/server/api/core/bitstreams/306c3366-0c01-4b95-8dfd-9edc9f4f626e/content#page=63) at unit specific energy is `dr/dτ = 1/√r`. Starting at `r = 1` gives `r = (1 + 3τ/2)^(2/3)`. The landing animation projects those paths onto the ASCII grid. The smaller sign-in and team illustrations use the same relation to time their pulses. The clock follows the particles’ proper time at an illustrative speed. The projection omits light travel delays, relativistic brightness and interactions between particles.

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
