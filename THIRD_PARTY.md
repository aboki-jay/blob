# Third-party material

The recipient landing screen uses Pip, Sprout, Sunny and the lavender flower from the project's [recipient landing design](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=493-10463), plus the existing Blob logo, Google G, Inter and Geist listed below.

The Share drawer’s share, globe and location-pin glyphs in `assets/icons/` are exported from the project’s [Share flow](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=475-5024).

The History filter uses the layout-dashboard, refresh-ccw-dot and app-window glyphs and divider from the [History filter design](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=468-4265). The glyphs use the same Lucide attribution as the other interface icons below.

Blob's own code is MIT licensed (see [LICENSE](LICENSE)). The built extension also includes the following.

| What | Where | Licence |
| --- | --- | --- |
| Google G on the Google sign-in button | [Google Identity artwork](https://developers.google.com/static/identity/images/g-logo.png), bundled locally | Google trademark, used under the [Sign in with Google branding guidelines](https://developers.google.com/identity/branding-guidelines) |
| Inter (font) | bundled from `@fontsource-variable/inter` | SIL Open Font License 1.1 |
| Geist (font) | bundled from `@fontsource-variable/geist` | SIL Open Font License 1.1 |
| Appearance icons (moon, sun-dim and monitor-cog) | [Lucide](https://github.com/lucide-icons/lucide/tree/main/icons) | [Lucide and Feather licence notices](public/LUCIDE-LICENSE.txt) |
| React, React DOM | bundled | MIT |
| Interface icons (close, history, comment, lock, resolved, disclosure, send, settings, file, warning, laugh, filter, log-in, external-link and check controls, the navigation inbox and the placeholder avatar shapes) in `assets/icons/` | exported from the project's Figma file | See interface icon attribution from [Lucide](https://lucide.dev), ISC |
| Blob mascot (`assets/icons/mascot.svg`, `public/icon/*.png`) | exported from the project's Figma file | Project artwork. Its licence has not been stated separately; see docs/STATUS.md. |

The sign-in email’s [logo and banners](docs/email/assets/) use the project’s artwork. Both banners are 2× PNG exports from their respective [light](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=433-4820) and [dark](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=450-4362) designs. The shared logo has a transparent background for both themes.

The full licence texts ship inside each package under `node_modules/` after `npm install`.

The revised Figma picker uses six variations of the project's Blob mascot. The previous design review used animal illustrations from [Twemoji v14.0.2](https://github.com/twitter/twemoji/tree/v14.0.2/assets/svg), by Twitter, Inc. and other contributors, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Only add assets and dependencies that can be redistributed. Access to the Figma file does not by itself grant the right to redistribute everything in it.
