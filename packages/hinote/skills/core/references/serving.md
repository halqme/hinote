# Showing and shipping a deck

| Goal                              | Command                     | Result                                                                                     |
| --------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------ |
| Present from this machine         | `hinote dev`                | `/` for the audience, `/presenter` with timer, progress, next preview, notes, laser        |
| Present to devices on the network | `hinote dev --host 0.0.0.0` | Presenter and sync off unless `HINOTE_PRESENTER=1` and `HINOTE_SYNC=1` are set             |
| Host on a static site             | `hinote build`              | `dist/`: `1.html`, `2.html`, … one page per slide, for any static host under any path      |
| Hand out one file                 | `hinote build --single`     | `dist/index.html` with every slide, opened without a server; with `--embed`, only the HTML |
| Mount in a server                 | `hinote assets`             | `public/` with only the files slides load                                                  |

A deck is a Hono app with a route for each slide: `/1`, `/2`, `/3`, and `/presenter/1`, `/presenter/2` for the presenter, and the root (`/`, `/presenter`) shows the first. Each route answers with that slide alone. Moving to another slide fetches its route and swaps the slide in with the deck's transition, so whatever runs in front of a slide runs every time it is opened. Steps stay inside a slide and never reach the server. `hinote build` writes every route out as a file.

`--single` step by step (each runs alone):

```bash
hinote render | hinote inline -o dist/index.html
hinote assets -o dist
```

## In a server of your own

A deck is a Hono app. Mount it and serve `public/` from `hinote assets` (on Bun, `serveStatic` comes from `@hono/bun`):

```ts
import { serveStatic } from "@hono/bun"; // or @hono/node-server/serve-static
import { Hono } from "hono";

import deck from "./deck.tsx";

const app = new Hono();
app.route("/", deck);
app.use("/*", serveStatic({ root: "./public" }));
```

On Node, use `serve` from `@hono/node-server` and `serveStatic` from `@hono/node-server/serve-static`. Node does not run TSX, so compile the deck first:

```bash
esbuild deck.tsx --bundle --platform=node --format=esm --packages=external \
  --jsx=automatic --jsx-import-source=hono/jsx --outfile=deck.js
```

Middleware goes on the app, in front of the deck, as anywhere in Hono. It runs for each slide that is opened, whether the browser opened the URL or the page fetched it to move there. A slide that it refuses never reaches the browser:

```ts
import { getCookie } from "hono/cookie";

app.use("/:slide{[0-9]+}", async (c, next) => {
  if (Number(c.req.param("slide")) < 3 || getCookie(c, "ticket")) return next();
  return c.redirect("/buy");
});
app.route("/", deck);
```

Register middleware before `app.route`; Hono runs handlers in the order they were added, so `deck.use()` after the deck exists would come after its slides. When a route answers with something other than one of the deck's slides, such as that redirect or a 401 page, the page opens it as an ordinary page. Pages are `no-store`, so each move asks the server again. The page fetches the slides either side ahead while it is idle, with a `Purpose: prefetch` header, so middleware that counts views can leave those out.

Cloudflare Workers: `main = "deck.tsx"` and `[assets] directory = "./public"` in `wrangler.toml`. Pass CSS as an imported string there, not a file URL. Sync reaches only pages on the same isolate.

Run `hinote assets` again after adding images. Bun, Node with `@hono/node-server`, and `wrangler dev` were checked; Deno and a deployed Worker were not. To reach the deck from farther away, put it behind a tunnel or any host that runs Hono; sync keeps pages in step only when they reach the same process.

A server or app that never runs the CLI can depend on `@hinotejs/core` instead of `hinote`. It is the same library, which `hinote` re-exports, without the CLI and its bundler: the deck goes through whatever the project already builds with. Import from `@hinotejs/core` and `@hinotejs/core/client` in place of `hinote` and `hinote/client`.

The page imports each client module, and each chart module of `@hinotejs/chart`, by its URL, and the page's import map says where its bundle is. The hinote CLI bundles them and writes the map itself. In a server of your own, bundle them with your own bundler, code splitting on, and name each bundle under the module's `url`: `deck.importMap = { [poll.url]: "/assets/poll.js" }`, with `poll` the module the slide imports. Every page carries the map. A page that imports a file the map does not name answers 500 with a `script-unbundled` error instead of serving a script that never runs. A string `src` is loaded as it is. A chart module of `@hinotejs/chart` is such a file too: bundle it and pass its URL to `<Chart src>`, as its guide says.

## Presenting with dev

- `/` is the audience view. Previous and next icons sit over the bottom of the slide and move as the arrow keys do, so when the presenter is on, the presenter and other views follow. `F` or the fullscreen icon fills the screen, and the icon switches to leave it. In Chrome and Edge, `I` or the picture-in-picture icon moves the slide and its previous and next icons into a small window that floats over other apps, such as during a live demo; the arrow keys work there too, and `I`, the icon, or closing that window brings them back. The icons stay hidden until the pointer moves. `/presenter` shows the slide, a timer (click to restart; it survives reloads), the clock, and a progress mark for each slide. The side column has a preview of the next key press and the notes, at the same size as the panel text. Notes take no space when a slide has none. Prev, Next, Overview, and Laser sit under the slide. `P` and `←` go back, `N` and `→` go forward, `O` opens an overview of every slide by number and title, and `L` toggles the laser. The underlined letters and arrows on the buttons are those keys.
- Keys: arrows, Page Up/Down, Space, Enter, Backspace, Home, End.
- The presenter sends the pointer. Pages sync through the deck (SSE at `/_hinote/events`, POST to `/_hinote/sync`), so other devices that reach the server follow; a window opened later jumps to the presenter.
- `dev` listens on port 4321 by default and advances to the next free port when 4321 is in use. Pass `--port 0` to let the OS pick a free port, or `--port <n>` to require a specific port; `--json` reports the bound URLs in the `listening` event.
- `dev` reloads the deck and open pages when a file in the deck directory changes. A deck that fails to load is reported, and the last good one keeps serving. It serves files inside the deck directory and any directories listed in `document.assets` or `--assets`, and refuses paths outside them.
- The presenter view and page sync are separate switches, both off unless turned on. `dev` turns both on when it serves this machine. With `--host 0.0.0.0`, or in a server of your own, they stay off unless the process runs with `HINOTE_PRESENTER=1` and/or `HINOTE_SYNC=1` (read per request with Hono's `env(c)`: `process.env` on Node and Bun, the bindings on Workers, such as a wrangler var). Until then `/presenter` answers 404 with no notes, and the sync endpoints answer 404 with no `data-sync` on audience pages. A server of your own can decide in code instead, with `presenter()` and `sync()` in front of the deck, which win over the environment; each can follow an auth check. The deck's routes read the decisions as `c.var.presenter` and `c.var.sync`. Anyone who reaches a deck with the presenter on can read the notes; anyone who reaches one with sync on can drive and follow the slides.

```ts
import { presenter, sync } from "hinote";
import { basicAuth } from "hono/basic-auth";

const app = new Hono()
  // Notes only behind auth; audience pages still follow.
  .use("/talk/presenter/*", basicAuth({ username, password }))
  .use("/talk/presenter/*", presenter({ enabled: true }))
  .use("/talk/*", sync({ enabled: true }))
  .route("/talk", deck);
```

Turn sync on for the routes the audience opens. Presenter alone does not make pages follow each other; sync alone does not serve notes.

- A served page holds one slide, so printing it prints that slide. To make a PDF of every slide, print the `--single` file and save as PDF: one page per slide at canvas size, every step shown. `hinote snapshot` writes a PNG of each slide.

## From code (`hinote/build`)

To build or check a deck from a script, Vite plugin, or Astro content loader without spawning the CLI, import `build` and `check` from `hinote/build`:

```ts
import { build, check, isHinoteError } from "hinote/build";

const checked = await check("slides/talk/deck.tsx");
if (!checked.ok) console.error(checked.problems);

// Write to disk, including presenter pages:
const written = await build("slides/talk/deck.tsx", {
  outDir: "dist/slides/talk",
  presenter: true,
});

// Or keep everything in memory (path + string | Uint8Array):
const inMemory = await build("slides/talk/deck.tsx");
```

- `outDir`: directory to write the output into. Omit it to get every generated page, runtime file, bundled `<Script>`, and referenced asset in `result.files` without writing to disk. Each entry has `{ path, content }` with `path` relative to the output root (`"index.html"`, `"_hinote/deck.css"`, `"images/a.png"`) and `content` as `string` for text or `Uint8Array` for assets.
- `presenter`: `true` includes `presenter.html` and `presenter/2.html`, `false` leaves them out even if `HINOTE_PRESENTER=1` is set; omitted follows `HINOTE_PRESENTER=1`.
- `single`: builds one `index.html` that opens without a server, with referenced assets alongside it. With `embed: true`, assets are inlined as `data:` URLs.
- `result.problems` and `result.warnings` have the same shape as `check()` (`hinote check --json`).
- Invalid options or deck, render, and `<Script>` bundle errors throw `HinoteError` with `code` and `hint` (exported with `isHinoteError`).

## Output of each command

- `build`: every route the deck answers, written by Hono's static site generation: `1.html`, `2.html`, `3.html` for the slides and `index.html` for the root, the stylesheet and runtime they share in `_hinote/`, and the files the slides refer to. Files from directories listed in `document.assets` or `--assets` are copied into `_hinote/assets/` and their references in HTML and CSS are rewritten to point there. A host answers `/3` with `3.html`, as GitHub Pages, Cloudflare Pages, and Netlify do (Vercel with `cleanUrls`). Pages link relative to the deck root, so the site works under any path, such as a GitHub Pages project site. Moving between slides fetches them, so the site must be served; opened from disk it shows only the first slide. With `--presenter` (or `HINOTE_PRESENTER=1` in the environment) it also writes `presenter.html` and `presenter/3.html` for each slide, synced with the audience pages between windows of one browser with `BroadcastChannel`; anyone can open them and read the notes. `--no-presenter` leaves them out even when `HINOTE_PRESENTER=1` is set.
- `build --single`: the audience view only (no presenter, pointer, or sync) in one file, with previous and next icons over the slide. They stay hidden until the pointer moves. The position is in the hash (`#3`). Files the slides refer to by relative path (`src`, `href`, `srcset`, CSS `url()`) are copied beside it with their paths (files from `document.assets` or `--assets` go into `_hinote/assets/` with rewritten references); files outside the deck directory and allowed asset roots, absolute paths, and other sites are left as they are. `--embed` puts them into the HTML instead.
- `snapshot`: hinote drives a Chromium over the Chrome DevTools Protocol: Google Chrome, Chromium, or Edge where installed, else the newest build in the caches of Playwright (Vitest's browser mode included), Puppeteer, or agent-browser. `HINOTE_CHROME` names the binary instead. With none, `npx playwright install chromium` downloads one. As root, hinote adds `--no-sandbox`. Extra Chromium flags go in `HINOTE_CHROME_FLAGS`; when Chrome dies on start, the error's `hint` has the tail of its stderr.
- The CLI bundles with Rolldown, which comes with hinote, on Bun and Node alike. It serves with `Bun.serve` on Bun and `node:http` on Node.

## One step at a time

| Command                                        | What it does                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `hinote check`                                 | Every problem with a code and a hint; exit 1 if there is one                                           |
| `hinote inspect`                               | Each slide's title, steps, notes, and files                                                            |
| `hinote refs`                                  | The files slides refer to, and whether each exists                                                     |
| `hinote render --page view\|presenter\|static` | One page's HTML (`--slide 3` for view and presenter), `<Script>` files imported by file URL, unbundled |
| `hinote inline [page.html]`                    | Bundles the `<Script>` files of a page from a file or stdin                                            |
| `hinote init --diff`                           | What differs from the settings and package ranges this version's init writes                           |

`hinote skills path core` prints this guide's directory, to copy into an agent's skills.
