---
name: hinote
description: Write, check, and ship slide decks with hinote, where each slide is a Hono JSX component rendered on the server and the deck is a Hono app. Use when a project has a deck.tsx that imports from "hinote" or "@hinotejs/core", or when asked to make slides with hinote.
---

# hinote

A deck is a TSX file whose default export is a `Hinote`: `const app = new Hinote()`, then `app.slide(...)` for each slide, top to bottom. Slides render on the server into one HTML page; nothing on a slide runs in the browser unless it goes through `<Script>`. This guide matches the installed hinote, so prefer it over memory.

## The loop

1. Edit the deck (`deck.tsx`, usually with one file per slide under `slides/`).
2. `hinote check --json`: loads the deck, renders each slide alone, looks for the files slides load, bundles each `<Script>`, and reads the source for mistakes a render cannot see. Exit 1 lists problems, each with a `code`, a `hint` that says how to fix it, and the slide numbers when it has them. Fix them before anything else.
3. `hinote inspect`: the outline of the deck, each slide under its section with its title, steps, and notes (`--json` for all of it). Read only the titles, in order: they should tell the whole story, each as a claim rather than a topic. Use it to confirm the deck says what you meant without opening a browser.
4. Look at it. `hinote snapshot --json` writes one PNG per slide at the canvas size (`shots/1.png`, `shots/2.png`, …). Every `<Step>` is shown (no mid-fade), so the picture is the finished slide. The same result reports layout: `problems` for what does not fit the canvas (exit 1), and `warnings` for what fits but reads badly (exit 0 alone). Each issue has `slides` (an array of slide numbers), `code`, `hint`, and a short selector. Mark intentional bleed with `data-hinote-bleed`. `--slides 2,5,8` photographs and reports only those slides; pictures keep their slide number (`shots/5.png`). The pictures come from Google Chrome, Chromium, or Edge, or a Chromium build that Playwright, Puppeteer, or agent-browser downloaded; `HINOTE_CHROME` names another. To present, run `hinote dev --json` (or `--port 0` for an OS-chosen port) in the background; its first line is `{"event":"listening","data":{"urls":[{"deck":...,"presenter":...}]}}`. Open `/<n>` for slide n.
5. Ship: `hinote build` (a static site, one page per slide; `--presenter` also writes the presenter pages, `--no-presenter` leaves them out even when `HINOTE_PRESENTER=1` is set), `hinote build --single` (one HTML file and the files it loads; `--embed` puts them in the HTML, to send as one file), or `hinote assets` beside a server of your own, where middleware in front of the deck runs for each slide. `hinote check && hinote build` stops on a broken deck.

Every command takes `--json` and `--help`. Errors come as `{"ok":false,"error":{"code","message","hint"}}`; the hint is usually the next command to run. Exit 2 means the command line was wrong: read `hinote help <command>`.

## Deck shape

```tsx
// deck.tsx
import { Hinote } from "hinote";

import agenda from "./slides/agenda.tsx";
import results from "./slides/results.tsx";

import style from "./style.css" with { type: "text" };

const app = new Hinote({
  document: { title: "Talk", aspect: "16:9" },
  css: style,
});

app.slide(<h1>Talk</h1>);
app.slide(agenda);
app.slide(results);

export default app;
```

```tsx
// slides/agenda.tsx
import { Hinote, Step } from "hinote";

export default new Hinote().slide(
  { title: "Agenda", notes: "Say why before how." },
  <section>
    <h2>Agenda</h2>
    <ul>
      <Step as="li">Why</Step>
      <Step as="li">How</Step>
    </ul>
  </section>,
);
```

```tsx
// slides/results.tsx: a section, its slides in order
import { Hinote } from "hinote";

const results = new Hinote({ section: "Results" });
results.slide({ title: "Size does not explain it" }, (slide) => (
  <h2>{slide.title}</h2>
));
results.slide(async () => <p>{await Bun.file("./notes.txt").text()}</p>);
export default results;
```

- `new Hinote(options)` starts with no slides. `.slide(body)` or `.slide(options, body)` adds one, and `.slide(child)` adds the slides of another `Hinote`, in its order, with its `section`, `theme`, `transition`, and `css`. The order of the calls is the order of the talk and of the URLs: `/1` (also `/`), `/2`, `/3`, nested slides included. `.slide()` returns the `Hinote`, so calls chain. `document` goes only on the outermost `Hinote`, the one `deck.tsx` exports; on a nested one it is an error when it is registered (`deck-option`).
- A body is one JSX element, or a function that returns one: use a function when the slide reads its `SlideContext` (`title`, `sections`, `number`, …) or awaits something. Several elements go in a fragment, `<>...</>`. Text, numbers, arrays, `null`, and promises are refused when `.slide()` is called (`slide-shape`).
- An expression written in the arguments of `.slide()` runs when `.slide()` is called, at the top of a module when the module loads. Components and body functions run when the slide is first drawn for a kind of page (the audience view, the presenter view, the single file); later requests to the same deck reuse that drawing.
- When slides share a frame, such as a title slide, a section divider, or a running head, register it once as a layout on the deck, `.layout("title", Title)`, and give each slide `layout: "title"` instead of wrapping its body. A layout receives `{ children, slide }`. A slide with no `layout` gets `"default"` when there is one; `layout: false` gets none. A nested `Hinote` that names a layout declares it, `new Hinote<{ Layouts: Layouts }>()`; see `references/api.md`. `<SectionBar>`, `<SectionDots>`, and `<Progress>` stay in place across slide transitions on their own; any other running head or footer in a layout moves with the slide unless you wrap its box in `<Morph name="footer">`.
- Register a nested `Hinote` as it is. Do not `.map`, `.flat()`, or `.flatMap()` it into its slides yourself (`flattened-deck`). Calling `.slide(...)` for each item of your data, or a `.map` that draws rows inside a slide, is fine.
- Register every slide before the deck is served or mounted with `app.route("/talk", deck)`; a slide added after the deck answered a request is an error (`slide-late`).
- `document: { pageNumber: true }` paints the slide number on each slide (`3 / 12`). A slide's `pageNumber: false` hides its own.
- `document: { trailingSlash: true }` serves slides and the presenter with trailing slashes (`/2/`, `/presenter/2/`), writes `2/index.html` in `hinote build`, and redirects slashless slide URLs.
- The canvas is 1080 px tall; 16:9 is 1920 x 1080 and 4:3 is 1440 x 1080. Size text and images for that canvas, not for a browser window.
- JSX is `hono/jsx`: write `class`, `style` as a string or object, and plain HTML elements. React hooks and event handlers do nothing on a slide.

## What makes a slide work

A deck that passes `check` and `snapshot` can still say nothing. Before you finish:

- One message per slide, and the title states it as a claim ("Size does not explain it", not "Relation to size").
- Every word is one a first-time reader already knows, and means only one thing. A slide is right when someone reading it cold gets exactly what you meant. Short space pushes you to invent words or to fall back on short, broad ones; write the plain phrase instead, and if it does not fit, cut something else from the slide rather than shortening the words. `--ref design` has examples.
- Every number sits next to what it is compared with.
- One emphasis per slide. Cut a dense slide down rather than shrinking its text or splitting it in two. `<Step>` is a last resort: someone who misses a step is left with a slide that makes no sense, so use as few as you can.
- Lay out with `Row`, `Column`, `Grid`, and `Card` and a numeric `gap`; do not write `px` for spacing.

`--ref design` has the reasons, the sources, and a checklist.

`hinote skills get talk` comes before all of this: how many slides the time allows, how the story runs, what a slide should hold, and rehearsal.

## Rules that are easy to get wrong

- Import CSS as text: `import style from "./style.css" with { type: "text" }`.
- Start from a palette instead of writing one: `import { themes } from "hinote"`, then `theme: themes.ink` (dark, also the default), `themes.paper` (warm light), or `themes.slate` (cool light). Use CSS for layout, not for picking a palette.
- CSS reaches only its own slides. Use `& { ... }` for the slide element itself; `:root`, `html`, and `body` do not match. Inner CSS (slide over nested `Hinote` over the outermost one) wins regardless of selectors.
- Relative paths (`<img src="./images/a.png">`, `url(bg.png)`) resolve from the deck file's directory and must stay inside it. A file in an installed package, such as `./node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2`, counts as inside even when the package manager links it from a store elsewhere. To load shared files outside the deck directory (such as `../shared/logo.svg` or `../../node_modules/...`), list their directories in `document: { assets: ["../shared"] }` or pass `--assets <dir>` to `dev`, `build`, `check`, `refs`, `assets`, or `snapshot`.
- A slide is HTML drawn on the server: anything that should happen in the browser (a click, a timer, state) goes in a client module, a `*.client.tsx` file that exports `clientModule(import.meta.url, (hinote) => { ... })`. The slide imports it with a relative path and adds it with `<Script module={x} />`; `hinote` exists only in that setup. `--ref client` has the rest.
- Steps: `<Step>` or any element with `data-hinote-step="n"`. Same `at` reveals together.
- The URL holds only the slide (`/3`, `/presenter/3`). There are no nested paths.
- Notes appear only in the presenter view.

## Packages

Components that need a larger dependency, such as a highlighter, live in packages of their own. `hinote skills` lists every guide this hinote ships, each saying when it applies; read the one that fits before using its package. A guide can be read before its package is installed.

## References

Load one with `hinote skills get core --ref <name>`:

- `api`: `Hinote`, `.slide()`, and every option, the components (`Row`, `Column`, `Center`, `Grid`, `Card`, `Flow`, `Table`, `Link`, `Cite`, `References`, `Contents`, `SectionBar`, `SectionDots`, `Progress`, `Step`, `Play`, `States`, `Morph`, `Script`), themes, and CSS.
- `client`: `<Script>` and the `hinote` browser API, with sync between presenter and audience.
- `serving`: presenting with `dev`, what `build` and `snapshot` write, programmatic `build` and `check` via `hinote/build`, mounting the deck in Bun, Node, or Cloudflare Workers, middleware in front of each slide, and the one-step commands.
- `embed`: embedding built decks in an existing static site (Astro, Vite, static hosts), dev proxying, `<iframe>` focus and fullscreen, trailing slashes, separate `tsconfig.json`, and speaker notes visibility.
- `design`: what makes a slide say something, how hinote supports it, and how to check it.
- `recipes`: a background image beside text, two columns, a chart drawn by hand, and other common slides.

`hinote help <command>` gives the options and examples for each command.
