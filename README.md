# LiveAtlas [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Discord](https://img.shields.io/discord/390942438061113344?color=8C9CFE&label=discord&logo=discord&logoColor=white)](https://discord.gg/DBduB9qyv3) [![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/JLyne/LiveAtlas/main.yml?branch=master)](https://github.com/JLyne/LiveAtlas/actions)


A map frontend built with [Vue.js](https://github.com/vuejs/vue) and Typescript. Supports [Dynmap](https://github.com/webbukkit/dynmap), [Squaremap](https://github.com/jpenilla/squaremap), [Pl3xmap](https://github.com/NeumimTo/Pl3xMap) and [Overviewer](https://github.com/overviewer/Minecraft-Overviewer).

![A LiveAtlas screenshot](https://minecraft.rtgame.co.uk/liveatlas/liveatlas8.png)

LiveAtlas is an alternative frontend which aims to provide a more modern interface and improved performance for busy maps. LiveAtlas is a drop-in replacement for Dynmap; Squaremap, Pl3xmap and Overviewer maps are supported with some additional configuration.

Development is ongoing, but the major features of each map plugin are supported.

You can see it in action [here](https://minecraft.rtgame.co.uk/map/build)

## Supported map features
[See the wiki](https://github.com/JLyne/LiveAtlas/wiki/Supported-Maps-and-Features)

## Supported Browsers
- Chrome 66+
- Edge 80+
- Firefox 60+
- Opera 53+
- Safari 11.1+

IE is not supported

## Download
LiveAtlas is available on [SpigotMC](https://www.spigotmc.org/resources/liveatlas-a-dynmap-frontend-for-the-modern-web.86939/), [Polymart](https://polymart.org/resource/liveatlas-alternative-map-ui.1977) and [MCMarket](https://www.mc-market.org/resources/22740/)

Dev builds are available in [Github actions](https://github.com/JLyne/LiveAtlas/actions/workflows/main.yml)

## Installation
[See the wiki](https://github.com/JLyne/LiveAtlas/wiki/Installation)

## Customisation
The index.html file can be edited to add custom favicons, styles or analytics, just like the map plugins original UIs. All LiveAtlas messages can also be modified here for translation purposes.
You are also free to build LiveAtlas yourself to make further changes.

## Real scene integration
LiveAtlas can optionally embed an external static "real scene" viewer (such as a pixel-art campus walking tour) as a **third view mode** next to the regular flat/isometric map views. The integration is **disabled by default**: without a `realScene` configuration entry, LiveAtlas behaves exactly as before.

Add a `realScene` object to `window.liveAtlasConfig` in `index.html`:

```js
window.liveAtlasConfig = {
    // ... servers/messages/ui as usual ...
    realScene: {
        enabled: true,                 // Optional, defaults to true when url is set
        url: './campus/',              // Path/URL of the viewer, resolved against document.baseURI
        label: '实景漫游',              // View title, defaults to 'Real scene'
        controlLabel: '实景漫游',       // Sidebar button label, defaults to label
        markerLabel: '进入实景',         // Marker popup button label, defaults to label
        returnLabel: '返回地图'          // "Back to map" button label, defaults to 'Back to map'
    }
};
```

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` (when `url` is set) | Set to `false` to disable the feature even if a `url` is configured |
| `url` | none | Required. Path or URL of the viewer. Relative paths are resolved against `document.baseURI` |
| `label` | `'Real scene'` | View title, used for the loading state and the iframe title |
| `controlLabel` | value of `label` | Label/tooltip used by the sidebar button |
| `markerLabel` | value of `label` | Label used by the "enter real scene" button in point marker popups |
| `returnLabel` | `'Back to map'` | Label of the floating "back to map" button shown in the real scene view |

Deployment:

- Build LiveAtlas as usual and copy the viewer's static files (its `index.html`, JS, CSS, assets...) into a directory next to the deployed LiveAtlas `index.html`, e.g. `dist/campus/` for `url: './campus/'`.
- No server-side changes are required; the viewer is loaded in an iframe and is expected to run entirely client-side.

Behaviour when enabled:

- Entry points:
  - a "real scene" button in the sidebar button row, to the left of the maps button (order: real scene, maps, markers, players). Clicking it (or pressing `M` on the 2D map) switches the map viewport to the real scene view mode, entering at the current map centre;
  - an "enter real scene" button at the top of every point marker popup that has a location (visible without scrolling), deep linking to the marker's location and name;
  - an "enter real scene" item in the map right-click context menu that spawns directly above the clicked `(x, z)` coordinate in safe collision-checked free flight (`exact=1&fly=1`, falling back to the nearest landmark when outside the campus bounds).
- Entering the view mode always deep links straight into the 3D tour. If no target is available the current map centre (or the world centre) is used as a fallback.
- The view mode owns the full map viewport: the LiveAtlas sidebar and Leaflet controls are hidden while active. The iframe fills the viewport and is destroyed when leaving the view mode (freeing WebGL/animation resources). Returning via the top-left "back to map" button, clicking the minimap, or pressing `M` automatically pans the 2D map to the visitor's latest 3D `(x, z)` coordinates.
- The URL hash preserves the LiveAtlas map segment verbatim while syncing `&realscene=1` (also supporting `?view=realscene` / `#realscene` deep links).
- Deep links use the viewer URL with the following query parameters (existing query parameters in `url` are preserved):
  - `x` and `z`: the marker's block coordinates, rounded to integers.
  - `name`: the marker's tooltip/label (only included when the marker has one).
  - `exact=1` & `fly=1`: optional flags used by right-click map entry to spawn directly above `(x, z)` in safe free flight rather than snapping to the nearest landmark.

  For example: `campus/?x=128&z=-64&name=图书馆` (nearest landmark walk point) or `campus/?x=128&z=-64&exact=1&fly=1` (safe aerial spawn directly above the coordinate).
- Embedded messaging protocol:
  - Viewer → LiveAtlas:
    - `{type: 'pixel-campus:ready'}` — dismisses the host loading overlay as soon as the first 3D frame renders.
    - `{type: 'pixel-campus:position', x: 128, z: -64}` — reports the visitor's latest 3D coordinates so returning to the 2D map centers there.
    - `{type: 'pixel-campus:close', x?: 128, z?: -64}` — requests leaving the real scene view (and optionally supplies final coordinates).
  - LiveAtlas → Viewer:
    - `{type: 'pixel-campus:enter', x: 128, z: -64, name: '图书馆'}` — teleports an already running viewer in place without reloading it.
  (messages received by LiveAtlas are only accepted when their source is the real scene iframe).

### Deployment for map.sitmc.club

This checkout is also used to deploy the Shanghai Institute of Technology campus map. The deployed site combines the
LiveAtlas frontend with the pixel-campus real scene viewer bundled in `pixel-campus/` and served from `./campus/`.
The viewer supports walking and collision-aware free flight (`F` toggles, `?fly=1` deep links straight into flight), and
is responsive for mobile/tablet use. See [DEPLOY.md](DEPLOY.md) for the build, upload and verification steps
(`node scripts/build-deploy.mjs`, `node preview/server.mjs`, `node preview/check.mjs`).

## Building
This repository uses [yarn zero-installs](https://yarnpkg.com/features/zero-installs), so all dependencies are provided without installing. You can run `yarn run serve` to start a local dev server, or `yarn run build` to build LiveAtlas.

## Support
If you find a bug, please create an issue with as must detail as possible. I'm working on this in my spare time, so fixes are on a best effort basis, but I'll eventually find time for them.

Please do not contact the Dynmap, Squaremap, Pl3xmap or Overviewer teams regarding any issue with LiveAtlas. They will be very upset.

## Donate
If you appreciate my work, feel free to:

<a href='https://ko-fi.com/jlyne' target='_blank'><img height='35' style='border:0px;height:46px;' src='https://az743702.vo.msecnd.net/cdn/kofi3.png?v=0' border='0' alt='Buy Me a Coffee at ko-fi.com' /></a>
___
  
Cross-browser testing provided by [Browserstack](http://browserstack.com/).
