# Third-party material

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

The full licence texts ship inside each package under `node_modules/` after `npm install`.

The revised Figma picker uses six variations of the project's Blob mascot. The previous design review used animal illustrations from [Twemoji v14.0.2](https://github.com/twitter/twemoji/tree/v14.0.2/assets/svg), by Twitter, Inc. and other contributors, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Only add assets and dependencies that can be redistributed. Access to the Figma file does not by itself grant the right to redistribute everything in it.
