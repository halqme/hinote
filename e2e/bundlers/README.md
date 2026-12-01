# One deck, two bundlers

A test, not an example. The deck has a `<Script>` file, a chart from `bars`, and a chart module. `bundlers.test.ts` builds it three ways: the hinote CLI's site, the CLI's one file, and esbuild with code splitting behind a Hono server of its own, which passes each bundle's URL to `src`. It opens each in Chromium and checks that they show the same: the script runs, the page draws both charts, and each step moves its own chart. The CLI is meant to bundle as any bundler does; this is where that is checked.

It runs where hinote finds a Chromium, as `hinote snapshot` does, and imports the workspace packages from their `dist/`, as the examples do.

```sh
# at the repository root
bun install
bun run build

# here
bun test
```
