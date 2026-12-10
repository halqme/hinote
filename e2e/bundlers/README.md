# One deck, two bundlers

A test, not an example. It is laid out as an app that serves a deck with its own build:

- `deck.tsx`: a deck with a `<Script>` widget on Hono's signals (`counter.client.tsx`), a chart from `bars`, and a chart module (`sales.chart.ts`). It does not know who bundles it.
- `build.ts`: the app's build. esbuild bundles what the slides import by file URL, with code splitting, into `dist/assets/`, and writes `dist/importmap.json`, which names each bundle under that URL.
- `server.ts`: the app's server. It sets the deck's `importMap` from that file, serves `dist/assets/`, and mounts the deck.

`bundlers.test.ts` builds the deck that way and with the hinote CLI, as a site and as one file, opens each in a headless browser with agent-browser, and checks that they behave the same: the widget follows its steps, the page draws both charts, and each step moves its own chart. The CLI is meant to bundle as any bundler does; this is where that is checked.

`pages.test.ts` builds `pages.tsx`, a deck with page numbers and slow slide and zoom transitions, with the CLI, and checks in the same browser that the page number stays where it is while a transition moves the slide, in the view and in the presenter view.

agent-browser finds a Chrome; where there is none, `bunx agent-browser install` downloads one. The test fails without a browser rather than skip. It imports the workspace packages from their `dist/`, as the examples do.

```sh
# at the repository root
bun install
bun run build

# here
bun run build && bun run start   # the app, at http://localhost:3000
bun test
```
