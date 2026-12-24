# 3RR browser demo

[Open the demo](https://sebastianspicker.github.io/3rr-cs2/).

This static demo uses the current control plane's olive interface and
**Server → Setup → Check result** workflow. All servers, players, observations,
and command responses are fictional. Actions run locally in your browser;
there is no authentication, API, RCON, or game server connection.

## Try it

1. Select a server, then **Prepare server**.
2. Choose game type, mode, map, and optional team names. Review the requested
   setup before sending it.
3. **Send setup** simulates submitting commands. The previous map observation
   remains separate from the request.
4. **Check live map** produces a separate simulated observation. It confirms
   the requested map in the fixture; mode and team names remain unverified.

Other behavior in the demo:

- A disconnected fixture produces a send error. **Reconnect** restores its
  simulated connection.
- Server search includes empty results and clear filters.
- Console supports `status`, command history, and local command feedback.
  **Commands** or **Ctrl/Cmd+K** focuses the console.
- Players supports search and simulated removal; Refresh restores the fixture.
- Match and advanced buttons show local action notices, and settings mark the
  last value sent.
- Account contains Appearance and demo notices for configuration pages.
- Theme choice persists; reloading resets other changes.

The demo leaves out parts of the control plane: questions before disruptive
actions, the **More** menu in the server list, Mute and Unmute, **Use** in the
command history, and choosing the first server by itself.

Below the interactive demo, a screenshot tour shows five real captures of the
control plane, clearly labeled as screenshots with simulated data. `build.mjs`
reads their captions from [`docs/screenshots/manifest.json`](../docs/screenshots/manifest.json)
and references them at `screenshots/<file>.png`.

That folder is not tracked in Git; the [Pages workflow](../.github/workflows/pages.yml) copies
`docs/screenshots/*.png` into it when publishing. Opening `index.html` directly
from a checkout will not show these five images unless you first create that
folder locally, for example with
`ln -s ../docs/screenshots design-preview/screenshots` (untracked, and not to
be committed).

## Source alignment

`build.mjs` renders the maintained production EJS templates using fixed demo
locals and a small, build-only renderer for their trusted syntax. It embeds
`control-plane/src/features/game-catalog/maps.json` for the setup choices.
It reads the stylesheet order directly from
`control-plane/scripts/build-css.mjs`, bundles those CSS modules, and copies
the production mark. The build adapts asset and navigation links
and omits production scripts and sign-out behavior.
The application runtime and production browser client remain independent.

Run from the repository root after changing templates, catalog, or styles:

```bash
node design-preview/build.mjs
node --check design-preview/preview.js
node design-preview/verify.mjs
```

The verifier runs `build.mjs --check` without writing files. It fails when
tracked HTML, styles, or mark differ from the current production
sources, when the demo references missing, external, or root-absolute assets
or uses runtime network APIs, when `preview.js` looks up an element that the
templates no longer contain, or when the screenshot tour's captions or file
names do not match `docs/screenshots/manifest.json`. No npm installation is
required.
`preview.js` owns local interactions; `preview.css` contains only demo
notices. Generated `index.html` and `panel.css` should be refreshed through
the build script instead of edited directly.

## Run locally and publish

Open `index.html` directly, or serve it:

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory design-preview
```

The [Pages workflow](../.github/workflows/pages.yml) verifies source alignment
and publishes only when manually dispatched from the default branch. Neither
pushes nor pull requests deploy the demo. Its artifact consists of `index.html`, `panel.css`,
`preview.css`, `preview.js`, `3rr-mark.svg`, `fonts/`
including licenses, and a `screenshots/` folder copied from
`docs/screenshots/*.png` for the screenshot tour. No build scripts or
production server code are published. All browser asset URLs work under a
repository subpath such as `/3rr-cs2/`, the current Pages path for this
repository.

Before publishing, exercise server selection, setup submission, separate map
observation, console, player filtering, keyboard tabs, account navigation,
theme switching, and narrow-screen layout in a browser. These static checks
do not validate a live CS2/RCON deployment.

## Fonts

Bundled Barlow Semi Condensed, Barlow Condensed and JetBrains Mono fonts use
the SIL Open Font License. Their notices are in `fonts/` and are published
with the demo. The files are the same ones production copies from its
`@fontsource` packages.
