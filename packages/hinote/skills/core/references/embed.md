# Embedding a deck in a site

A built deck is a folder of static files whose links are relative to its own root, so it can live under any path of an existing site (`/slides/talk/`) and be linked directly or embedded in an article with an `<iframe>`.

## Placing built decks in a static site

Put each deck's source in its own folder (for example `slides/talk/deck.tsx`) and build it into the site's output directory under `/slides/<name>/`:

```bash
astro build && hinote build slides/talk/deck.tsx -o dist/slides/talk
```

Run `hinote build` **after** the site's own build (`astro build`, `vite build`, or similar). Most site builders empty `dist/` before writing, so building slides first wipes them out. If you have several decks, build each into its own folder (`dist/slides/talk-a`, `dist/slides/talk-b`).

You can build into `public/slides/talk` instead and let the site copy it into `dist/`, but building into `dist/` after the site build keeps generated files out of `public/` and out of version control.

`hinote build` writes `index.html`, `1.html`, `2.html`, … and `_hinote/`. Moving between slides fetches `/slides/talk/2`, so the host must serve `2.html` for `/2` (clean URLs). GitHub Pages, Cloudflare Pages, and Netlify do this by default; on Vercel, set `"cleanUrls": true` in `vercel.json`. If your host does not support clean URLs, build with `hinote build --single -o dist/slides/talk/index.html` instead: it writes one HTML file (with copied assets beside it) that navigates by hash (`#2`) and needs no clean-URL rewrite.

## Dev server proxying

Run `hinote dev` alongside the site's dev server and proxy `/slides/<name>/` to it, stripping the prefix so the deck receives `/`, `/2`, `/_hinote/client.js`, and `/_hinote/events`:

```bash
hinote dev slides/talk/deck.tsx --port 4321
```

In Vite (`vite.config.ts`):

```ts
export default {
  server: {
    proxy: {
      "/slides/talk": {
        target: "http://127.0.0.1:4321",
        rewrite: (path) => path.replace(/^\/slides\/talk/, "") || "/",
      },
    },
  },
};
```

For multiple decks in dev, give each `hinote dev` its own `--port` (`4321`, `4322`, …) and add a proxy entry per path.

`hinote dev` uses Server-Sent Events at `/_hinote/events` for live reload and presenter sync; Vite's proxy streams SSE without extra configuration.

**Astro trailing-slash caveat:** Astro's dev server applies its `trailingSlash` rule and route matching before Vite's `server.proxy` runs. If `trailingSlash: "never"` is set, Astro strips the trailing slash from `/slides/talk/` before the proxy sees it, which breaks the deck's relative `<base href="./">` links. Either use `trailingSlash: "ignore"` (the default) or `"always"`, or register a Vite plugin with a `configureServer` middleware that redirects `/slides/talk` to `/slides/talk/` and proxies `/slides/talk/` before Astro's middleware runs.

## Embedding in an article

Embed a deck with an `<iframe>` sized to its aspect ratio (`16 / 9` by default, `4 / 3` for `aspect: "4:3"`). The deck scales its canvas to fit the frame:

```html
<iframe
  src="/slides/talk/"
  title="My talk"
  loading="lazy"
  allow="fullscreen"
  style="width: 100%; aspect-ratio: 16 / 9; border: 0;"
></iframe>
```

- **Focus and keyboard navigation:** Arrow keys, Space, and `F` listen on the iframe's own `document`, so they work only after the reader clicks inside the iframe. Before it has focus, those keys scroll the host page instead. The audience view's previous and next icons appear when the pointer moves over the slide, so readers can click to advance (which also focuses the iframe for keyboard navigation).
- **Fullscreen:** The fullscreen icon and `F` call `document.documentElement.requestFullscreen()`. Browsers block fullscreen inside an iframe unless `allow="fullscreen"` is set on the `<iframe>`.
- **Picture-in-picture:** The audience view leaves out its picture-in-picture icon and `I` inside an iframe, as browsers open that window only from a top-level page.
- **Lazy loading:** `loading="lazy"` defers loading the deck's HTML, runtime, and images until the reader scrolls near it, which is right for decks embedded further down an article. Omit `loading="lazy"` when the deck sits above the fold so it paints immediately.

## Trailing slashes, relative links, and mount paths

Every built deck puts `<base href="./">` on `index.html` and links its stylesheet (`_hinote/deck.css`), runtime (`_hinote/client.js`), slides (`2`, `3`), and assets (`./photo.png`) relative to that base:

- At `/slides/talk/`, `./` resolves to `/slides/talk/`, so `_hinote/deck.css` and `2` load from `/slides/talk/`.
- At `/slides/talk` (no trailing slash), if the host serves `slides/talk/index.html` without redirecting to `/slides/talk/`, `./` resolves to `/slides/` and every asset and slide link 404s.

Always link to and embed `/slides/<name>/` with a trailing slash. Static hosts such as GitHub Pages, Cloudflare Pages, Netlify, and Vercel redirect `/slides/<name>` to `/slides/<name>/` automatically when it is a directory with `index.html`. If you serve behind a custom reverse proxy or server, add a 301 or 308 redirect from `/slides/<name>` to `/slides/<name>/`.

Because every internal link is relative to `<base href>`, the same build works under any directory path (`/slides/talk/`, `/2026/talk/`, `/posts/intro/slides/`) with no base-URL configuration. Give each deck its own directory so `_hinote/` and numbered slide files (`1.html`, `2.html`) never collide with another deck or with the host site's routes.

Links inside a slide that point back to the host site (such as `<a href="/">`) navigate inside the iframe unless they carry `target="_top"` or `target="_blank"`.

## Separating TypeScript configs

A site built with Astro, React, Preact, or Vue has its own root `tsconfig.json` with a different JSX runtime. Hinote slides use `hono/jsx`, so keep their TypeScript config separate:

1. Exclude the slides directory from the site's root `tsconfig.json` so `tsc` or `astro check` does not typecheck Hono JSX with the site's JSX runtime:

```json
{
  "exclude": ["slides"]
}
```

2. Put a `tsconfig.json` inside `slides/` (the same config `hinote init` writes):

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "Preserve",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "jsxImportSource": "hono/jsx",
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "strict": true,
    "skipLibCheck": true
  }
}
```

Check the slides separately with `tsc -p slides/tsconfig.json --noEmit` (or `hinote check slides/talk/deck.tsx`). A `*.client.tsx` file that renders DOM JSX still starts with `/** @jsxImportSource hono/jsx/dom */` (see `--ref client`), which overrides `slides/tsconfig.json` for that file.

## Presenter pages and speaker notes

By default, `hinote build` writes only the audience pages; presenter routes (`presenter.html`, `presenter/2.html`) are omitted and speaker notes do not appear in the built HTML.

Presenter pages are written only when `HINOTE_PRESENTER=1` is set in the environment during `hinote build`. On a static host, anyone who knows `/slides/<name>/presenter` can open those files and read every speaker note — static files have no authentication.

Leave `HINOTE_PRESENTER` unset in CI and production builds unless you intentionally want speaker notes public. Keep `HINOTE_PRESENTER=1` (and `HINOTE_SYNC=1`) for local `hinote dev` (which turns both on automatically on localhost), or serve the deck from a server of your own with `presenter()` behind an auth check and `sync()` for the audience (see `--ref serving`).
