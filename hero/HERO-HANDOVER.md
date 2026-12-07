# Monumental Passage hero handover

The Passage opens on the temporary moonlit terrain built by AICANFEEL. Each sculpture and numbered marker leads to a phase. Dragging or scrolling moves the camera to the next entrance. Activating a marker asks the host app to open that phase. The phase navigation in the host app offers the same destinations with a keyboard or touch.

The current scene uses procedural geometry and a local Three.js browser build. The desktop fallback image is a still of the authored scene. A lightweight portrait illustration keeps the markers usable with WebGL unavailable. All hero assets live in this directory.

## Regenerate the browser bundle

Make geometry and lighting changes in `scene.js`. From the integrated `site/` directory, run this command with esbuild `0.28.1` available on the command path.

```powershell
esbuild ./hero/scene.js --bundle --format=esm --platform=browser --target=es2022 --minify --tree-shaking=true --legal-comments=inline --outfile=./hero/scene.bundle.js
```

`landscape.js` loads the generated `scene.bundle.js` for the default landscape. The handover includes the authored `scene.js`, the original Three.js inputs, and `vendor/LICENSE-three.txt`. The generated bundle preserves the Three.js copyright and MIT identifiers.

The integrated preview passed from a nested project path with a same-origin script policy on the host. The browser fetched `scene.bundle.js` as a single renderer module. WebGL startup, desktop wheel and keyboard navigation, touch swipe and entry, the no-WebGL poster route, and the replacement-renderer hook all passed. The release-check bundle was 579,973 bytes and matched the bundle used for the controlled comparison.

## Swap the placeholder for the rendered hero

Keep `landscape.js` as the host entry point. Its `mountHero(container, options)` method accepts the phase list and the host's navigation callbacks. A final renderer can be injected through the optional `createScene` method on `options`. The host phase IDs, destination routes and browser history stay in the host app.

```js
import { mountHero } from './hero/landscape.js'
import { mountFinalRender } from './final-hero/final-render.js'

const hero = mountHero(container, {
  worlds,
  onFocus: setSelectedPhase,
  onSelect: openPhase,
  reducedMotion: systemOrUserPreference,
  createScene: mountFinalRender,
})
```

`createScene` receives `{ canvas, worlds }` and returns a renderer or a promise for one. An unavailable renderer can return `null` to show the fallback. The renderer exposes the following methods.

- `render({ width, height, progress, panorama, xParallax, yParallax })` draws the scene into the supplied canvas. Dimensions are in CSS pixels. `progress` goes from `0` to `worlds.length - 1` and includes fractions during a transition. `panorama` starts at `1` and settles to `0` when a phase is focused. The parallax terms are between `-1` and `1` for fine-pointer movement and are `0` in reduced motion.
- `render()` may return one `{ x, y, visible }` marker position per world in the same order. `x` and `y` are measured in CSS pixels from the top-left of the hero. Returning no marker positions uses the fallback layout.
- Optional `setActive(value)` is called when the Passage is shown or covered and when the browser tab changes visibility. Use it to pause or resume playback that the renderer starts itself.
- Optional `setReducedMotion(value)` receives the viewer's motion setting.
- `destroy()` releases resources owned by the renderer, including any video playback, textures, handlers or animation loops it creates.

For rendered video, map `progress` to the designated timeline offsets and return the marker positions authored for each stop. For a live model, use `progress` along the camera path and project named anchors into the hero viewport. The hero module schedules `render()` while positions are changing and suspends it when a phase covers the Passage.

## Host controls

- `focus(id)` moves the camera to a phase ID. It is safe to call from the phase navigation. Ordinary browsing starts in the panorama without a `focus()` call.
- `setActive(value)` enables the Passage while its view is visible and releases interactions while another phase covers it.
- `setReducedMotion(value)` controls camera easing and pointer parallax.
- `destroy()` removes the hero and releases the current scene.

The host can reserve space for overlay controls with `--monumental-hero-left`, `--monumental-hero-top`, and `--monumental-hero-bottom` in pixels or rems. Keep the left inset close to zero if the title sits above the phase markers in the wide vista. Review the smallest supported portrait and landscape layouts with the final render and its own marker positions.
