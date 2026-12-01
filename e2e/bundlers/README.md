# One deck, two bundlers

A test, not an example. It is laid out as an app that serves a deck with its own build:

- `deck.tsx`: a deck with a `<Script>` widget (`counter.client.ts`), a chart from `bars`, and a chart module (`sales.chart.ts`). It does not know who bundles it.
- `build.ts`: the app's build. esbuild bundles what the slides import by file URL, with code splitting, into `dist/assets/`, and writes `dist/importmap.json`, which names each bundle under that URL.
- `server.ts`: the app's server. It sets the deck's `importMap` from that file, serves `dist/assets/`, and mounts the deck.

`bundlers.test.ts` builds the deck that way and with the hinote CLI, as a site and as one file, opens each in headless Chrome over the DevTools Protocol, and checks that they behave the same: the widget runs, the page draws both charts, and each step moves its own chart. The CLI is meant to bundle as any bundler does; this is where that is checked.

It needs Chrome, and fails without it rather than skip; set `CHROME_PATH` to use another Chromium. It imports the workspace packages from their `dist/`, as the examples do.

```sh
# at the repository root
bun install
bun run build

# here
bun run build && bun run start   # the app, at http://localhost:3000
bun test
```
