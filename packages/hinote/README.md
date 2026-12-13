# hinote

Write slides with Hono and Hono/JSX.

- **Slides are code.** Each slide is a component, so it can read a file or fetch data while it renders. Lay it out with `Row`, `Column`, `Grid`, and `Card`, and start from `themes.ink`, `themes.paper`, or `themes.slate`.
- **A deck is a Hono app, with a route for each slide.** `hinote dev` presents it, `build` writes every route out as a static site (or, with `--single`, one HTML file), and `app.route()` mounts the same deck in a server of your own, where middleware runs for each slide that is opened. Such a server can depend on [`@hinotejs/core`](https://github.com/halqme/hinote/tree/main/packages/core), the library `hinote` re-exports, without the CLI and its bundler.
- **The install stays small.** The [comparison](https://github.com/halqme/hinote/blob/main/bench/README.md) with Slidev, Marp, and hono-decks measures the install, the dev server, and the build. Those numbers are the latest benchmark run, not this file.

Code, formulas, diagrams, charts, icons, and QR codes are separate packages, so a deck installs only what it shows: `@hinotejs/code`, `@hinotejs/katex`, `@hinotejs/d2`, `@hinotejs/mermaid`, `@hinotejs/chart`, `@hinotejs/icon`, and `@hinotejs/qr`. Their guides ship with hinote (`hinote skills`).

New to hinote? Run `hinote init`, then `hinote skills get core` for the loop and references.

## Getting started

hinote runs on Bun or Node.

```bash
# Bun
bunx hinote init my-talk
cd my-talk
bunx hinote dev

# Node
npx hinote init my-talk
cd my-talk
npx hinote dev
```

`init` writes `deck.tsx`, `style.css`, `tsconfig.json` (JSX from `hono/jsx`; a client module that renders in the page names `hono/jsx/dom` at its top), and a `package.json` that depends on `hinote` and `hono`, then installs them with the package manager that started it: `bunx` runs `bun install`, `npx` runs `npm install`, and `pnpm dlx` and `yarn dlx` use pnpm and yarn. It prints the command it runs; `--no-install` skips it, and a failed install keeps the files and says how to try again. It never overwrites a file. After upgrading hinote, `hinote init --diff` compares the project's `tsconfig.json` and package ranges with what this version would write, and changes nothing. In a directory that already has a `package.json`, it leaves that file alone, installs nothing, and prints what to add. Every command afterwards goes through the CLI the same way: `bunx hinote dev`, `npx hinote build`, and so on.

From here, add slides, images, steps, code, and a theme, then present with `hinote dev` or hand the deck out with `hinote build`. `hinote skills get core` walks the same loop with the references for the API, browser code, serving, and recipes.

## Documentation

The guide ships with the package and matches its version. `hinote skills get core` prints it, and `--ref <name>` prints one reference. The same files are in [`skills/core`](skills/core/SKILL.md):

- [`api`](skills/core/references/api.md): `Hinote`, `.slide()`, and their options, the components, themes, and CSS.
- [`client`](skills/core/references/client.md): `<Script>` and the `hinote` browser global.
- [`serving`](skills/core/references/serving.md): `dev`, `build`, `snapshot`, mounting the deck in Bun, Node, or Cloudflare Workers, middleware in front of each slide, and the one-step commands.
- [`recipes`](skills/core/references/recipes.md): images beside text, a headline and its lead, columns, aligned cards, data from a file, charts, and a figure with its caption.

[Developing hinote](https://github.com/halqme/hinote/blob/main/CONTRIBUTING.md)

## Limits

- **Sync lives in memory.** Pages sync through a hub inside the process that serves the deck (`sync()` / `HINOTE_SYNC`). Pages that reach different processes do not follow each other: several isolates of a deployed Worker, several instances behind a load balancer, or serverless functions. Long-lived connections may also be cut where a host limits them. A host that needs cross-process follow chooses its own sync backend at the middleware boundary; the core does not.
- **Prerendered pages sync within one browser.** They use `BroadcastChannel`, so a phone or another computer does not follow.
- **Not tried yet:** Deno, a deployed Cloudflare Worker, and other serverless hosts.
