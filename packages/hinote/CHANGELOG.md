# Changelog

What changed in each published version of hinote. Newest first. The GitHub release for a version uses that version's section as its body.

## Unreleased

- Breaking: a deck is a Hono app with a route for each slide, `/1`, `/2`, `/3`, and `/presenter/1`, `/presenter/2`, and each answers with that slide alone; the root shows the first. Moving to a slide fetches its route and swaps the slide in with the same transitions, `<Morph>` pairs included, so middleware in front of the deck (`app.use(...)` before `app.route("/", deck)`) runs for every slide that is opened, and a slide it refuses never reaches the browser. A route that answers with something other than a slide, such as a redirect, opens as an ordinary page. The page fetches the slides either side ahead with a `Purpose: prefetch` header. Pages share a stylesheet and the runtime at `_hinote/deck.css` and `_hinote/client.js`, and name the deck root in a relative `<base href>`, so links between slides are relative (`<Link>` writes `3`, not `/3`).
- Breaking: a page holds one slide at a time, so a script that finds its elements with `document.querySelectorAll` when it loads sees only the slide on screen. `hinote.mount(selector, setup)` calls `setup` for each matching element of every slide as the slide enters, and what it returns as the slide leaves; `hinote.observe` stops by itself once its slide leaves. A script runs once, when the first slide that carries it enters. `@hinote/chart` uses `mount`.
- Breaking: `hinote build` writes every route as a static site, `index.html`, `1.html`, `2.html`, and with the presenter on `presenter.html` and `presenter/1.html`, through Hono's static site generation; it works under any path, so it needs no `--base`. `hinote prerender` is gone. The one HTML file is `hinote build --single`, which `--embed` now requires, and `deck.render()` renders it. `deck.renderSlide(index, role)` renders one slide's page, and `hinote render --page view --slide 3` prints it. A served page prints only its slide; print the `--single` file for a PDF of every slide.
- An unknown deck, document, or slide option, transition, transition key, theme group, or CLI command is answered with the nearest name in its `hint`, such as `Did you mean "document.aspect"?` for `aspect` beside `document`, or with every name it takes when none is near.
- Breaking: the options only the top-level deck may set move into `document`: `createSlide({ document: { title, lang, aspect, presenter, pageNumber }, theme, css }, [...])`. `section`, `theme`, `transition`, and `css` stay where they are, and a slide's own `title` and `pageNumber: false` too. The old keys at the top of the deck options are unknown options, and a nested deck that sets `document` is an error (`deck-option`).
- The `@hinote/*` component packages install the new package `@hinote/shared`, which holds the code they share. A deck does not import it.
- New package `@hinote/qr`: `<Qr value="https://…">` draws a QR code as inline SVG while the slide renders, in the color of the text around it with nothing under it, and the empty space around it a reader needs. `color` (several make a gradient), `background`, and `finderColor` set its colors; `shape` and `finder` draw the modules and corner squares as squares, rounded squares, or dots; `logo` puts an image in the middle at level H. `size`, `level`, `margin`, and `label` are optional. It needs nothing from Node, so it runs on Cloudflare Workers too.
- `hinote check` warns when colors a deck passes to a component, such as `<Qr>`, are below the contrast it asks for against their background, the wrong way round, or not colors it can read. A component asks for it with `data-hinote-contrast`, as `@hinote/types` describes.
- `<Code highlight="1-3">` dims every other line, and `highlight={["all", "1-3", 5]}` moves the highlight at each step, from the whole code to lines 1 to 3 to line 5, numbered with the slide's `<Step>`s. It needs no script, and a snapshot or a printout shows the last set.
- `<Contents slide={slide} />` draws a table of contents from the deck's sections: each nested deck's `section` with the title of its first slide, linked to that slide by its `id`, and the section the slide is in marked as current; `skipCurrent` leaves that section out, such as the one the contents page is in. The render function also receives the same list as `contents`.
- `<SectionBar>`, `<SectionDots>`, and `<Progress>` show where the talk is: the outermost sections in a row with the current one marked, a dot for each slide of the current section, and a bar through the deck with a tick at each section. The render function receives its slide's `number` and the deck's `total`.
- `<Cite source="knuth" />` writes a citation such as `[1]`, and `<References sources={sources} />` lists the cited sources on a slide of its own. Numbers follow the order the deck first cites each source, across slides, and a source cited twice keeps its number.
- New package `@hinote/icon`: `<Icon name="mdi:home">` draws any Iconify icon as inline SVG while the slide renders, named as icones.js.org shows it (`mdi:home`) or as a UnoCSS class (`i-mdi-home`), from the icon sets the deck installs as `@iconify-json/<prefix>`. It is as tall as the text by default and takes its color. On Cloudflare Workers, where only what the deck imports is bundled, `addCollection` takes a set the deck imports.
- Breaking: `hinote snapshot` drives Chromium over the Chrome DevTools Protocol only, and `--browser` and `HINOTE_CHROME_FOR_TESTING` are gone. It uses Google Chrome, Chromium, or Edge, else the newest build Playwright (Vitest's browser mode included), Puppeteer, or agent-browser downloaded, chrome-headless-shell included; `HINOTE_CHROME` names the binary. agent-browser and the puppeteer package are no longer drivers, and `data.browser` in the JSON is the binary's path.
- New package `@hinote/core`: the library alone, without the CLI. A server or an app that serves a deck itself can depend on it and build with its own bundler, or with none; it does not install Rolldown. `hinote` depends on it and re-exports it, so a deck still imports from `hinote` and `hinote/client`.
- `<Chart>` animates in a server of your own too: `@hinote/chart` ships its page code already bundled and puts it in the page, instead of leaving it for the CLI to bundle. A package can do the same with `<script type="module" data-hinote-script="name">`, which the page keeps once, at its end.
- A deck served without the CLI answers 500 with `script-unbundled` when a slide has `<Script>` with a file URL, which only the CLI bundles, instead of serving a script that never runs. Pass the URL of a script you built as a string `src`.
- New package `@hinote/mermaid`: `<Mermaid>` draws a Mermaid flowchart, state, sequence, class, ER, or XY chart diagram as SVG while the slide renders, in the deck's colors and fonts, with no script in the page. It runs without a DOM, also on Cloudflare Workers.

- `<D2>` no longer paints its theme's background, which was white with the default theme and could not be changed from deck CSS: the slide shows through the diagram. `background` keeps the theme's.
- A relative path through `node_modules` may name a file of an installed package, such as a font, even when the package manager links it from a store outside the deck directory (Bun, pnpm). Other links that lead out of the deck directory are still refused.
- `<Morph name="title">` around any element, an HTML element or a component such as `<Card>` or `<Code>`, moves and resizes it into the element of the same name on the next slide, with the View Transitions API. It adds no element of its own. Pairs morph whatever the slide's transition, and the rest of the slide follows the transition. `<Morph from="source">` leaves that element's box, and `<Morph resume>` leaves the box that name last had on this slide.
- `<States>` replaces one arrangement with the next on a key press and the slide stays one slide. A hidden scene takes no space. `<Morph>` moves elements between scenes. A `<Step>`, `<Play>`, or `<States>` inside a scene is an error.
- Slide transitions add `"slide-up"`, `"zoom"`, and `"wipe"`, and take their own timing as `{ name, duration, easing }`.
- `<Step effect>` moves a step into place as it fades in: `"up"`, `"down"`, `"left"`, `"right"`, or `"zoom"`. Steps no longer fade under reduced motion. `<Step space={false}>` gives its box back while it is hidden, and the key that shows or hides it moves each `<Morph>` still on the slide. `effect` on that step is an error.
- `hinote skills get talk` is a guide to planning a talk before and while writing the deck: how many slides the time allows, the order of the story, what goes on one slide, layout, color, and steps. `--ref delivery` covers rehearsal, the day of the talk, and questions.
- The CLI bundles decks and `<Script>` files with Rolldown on Bun and Node alike, and hinote installs it. On Node it serves with `node:http`. `esbuild` and `@hono/node-server` are no longer peer dependencies, `hinote init` no longer adds them, and the CLI no longer hands a run to Bun when they are missing. A deck that installed them for hinote can remove them.
- `hinote check` no longer hangs on JSX written in a prop after a sibling element, such as `<p>lead</p><Card footer={<p>2020</p>}>`. The source checks read the file with the parser Rolldown comes with.
- `hinote build` floats previous and next icons over the slide. They reveal a step before moving on, and stay hidden until the pointer moves. The audience page (`/`) enters full screen from the fullscreen icon or `F`. The icon switches to leave full screen, and stays hidden until the pointer moves. The presenter has neither.
- The presenter view puts the timer, a progress mark for each slide, a preview of the next key press, and the notes in the side column. Notes are the same size as the panel text and take no space when a slide has none. Prev, Next, Overview, and Laser sit under the slide. `P` and `←` go back, `N` and `→` go forward, `O` opens the overview, and `L` toggles the laser. Those letters and arrows are underlined on the buttons. The overview lists titles.
- Layout props are typed to what renders: `align` and `justify` take their CSS keywords, `gap` a number or a length with its unit (`"1.5rem"`, `var(...)`, `calc(...)`), and `<Step as>` and `<Play as>` an HTML element. A misspelled keyword or a unitless `gap="2"` is a type error, and `gap="2"` is also an error at render with how to write it. A nested deck that sets a top-level option names it, with code `deck-option` and where it belongs.
- `hinote inspect` shows the outline: each slide indented under the sections of its nested decks, with its `id` and transition. The JSON has `sections` and `id`.
- `hinote build --embed` puts the files the slides load into the HTML as data: URLs, so the one file is the whole deck. `check` warns (`remote-file`) about files a slide loads from the network, which a built page shows only online.
- `hinote check` reports more mistakes that otherwise pass in silence, each with how to fix it: an `on*` handler on a slide (`server-handler`), a state or effect hook in a slide file (`server-hook`), `<Script src>` given a source file as a string (`script-src`), and a `<Step>` in a list without `as="li"` (warning `step-in-list`). `createSlide(<Title />)` is reported as `slide-shape` with the fix, a relative `new URL()` without a base gets a hint, and an error a component throws keeps its own code and hint.
- A deck or `<Script>` that does not bundle is reported with the bundler's reason, such as the import that does not exist, instead of "Bundle failed".
- `<Math tex="\\frac{1}{2}">` is rejected with a hint: in a JSX attribute the backslash is already literal, so the doubled one was a line break and the word "frac".
- Breaking: `<Code>` moved to the new package `@hinote/code`, and its themes to `@hinote/code/themes`. `hinote` no longer exports `Code`, `CodeProps`, or `hinote/code-themes`, and no longer installs `@pierre/highlights`. Add `@hinote/code` and change the import.
- `hinote` and every `@hinote/*` package share one version and are released together.
- New package `@hinote/katex`: `<Math tex="...">` renders LaTeX as MathML while the slide renders, as a block or `inline`.
- `hinote.observe(element, handler)` reports `{ active, step, steps }`: whether the element's slide is shown, and how many of its steps are out. A copy outside the deck, such as in the presenter's previews, is never active.
- `<Play count={n}>` takes the next n steps of the slide for code in the page to play, numbered with its `<Step>`s and hidden by nothing; `hinote.observe` counts them for the element. The element carries `data-hinote-play`, which `<Chart>` writes for itself.
- `<Script src>` can name a `.js` file by the name it compiles to: when it does not exist, its `.ts` or `.tsx` source is bundled, as TypeScript resolves imports.
- `HinoteClient`, `Position`, `Role`, and the markup `<Script>`, `<Step>`, and `<Play>` write are described in `@hinote/types`, so a package can put code in the page without importing hinote. `hinote/client` still exports the same types.
- The `@hinote/*` component packages depend on `hono` (and `@hinote/chart` on `@tanstack/charts`) instead of asking the deck for it as a peer.
- `hinote skills get code`, `katex`, `d2`, and `chart` print the guide to each package, also before it is installed, and say when the deck has a different version of the package. The core guide lists the packages and what each is for.
- New package `@hinote/chart`: `<Chart>` draws a TanStack Charts chart as SVG while the slide renders and animates it in the page, with `bars`, `lines`, `areas`, and `dots` for the common charts, and TanStack's `defineChart`, marks, and scales exported for the rest, so a deck needs no `@tanstack/charts` of its own. `steps={[...]}` moves to the next chart at each step.
- New package `@hinote/d2`: `<D2>` draws a D2 diagram as SVG while the slide renders, with `theme`, `sketch`, `layout`, and `scale`.
- The package is built file for file instead of bundled, and declares no side effects, so a bundle keeps only what it imports. Importing only `Row` adds about 0.5 KB gzipped instead of 8 KB.
- `hinote init` writes a deck with no `<Code>`, so a new deck needs only `hinote` and `hono`.
- An error a `@hinote/*` package throws is reported like hinote's own, with its code and hint.
- A package the deck imports that loads a worker or WebAssembly from next to itself through `import.meta.url` now finds it. Before, it looked in the temporary directory the deck runs from.
- `Theme` and `SlideContext` are defined in the new `@hinote/types` package, which hinote now depends on. `hinote` still exports both, so existing imports keep working.

## 0.5.2

- A top-level deck can set `lang` to a language tag such as `"ja"`. It is written on `<html lang>` of the audience page, the presenter page, and the built file.
- The published package includes `CHANGELOG.md`.
- `hinote snapshot --slides 2,5,8` photographs and reports only those slides. Pictures keep their slide number.
- `hinote snapshot` warns with `title-wrap` when a slide's first heading takes more than one line.
- A deck whose `lang` is `ja` or `ja-*` breaks slide text between phrases (`word-break: auto-phrase`), and `hinote snapshot` warns with `lone-character` when wrapped text leaves one character alone on a line.
- `<Flow>` lays out boxes with an arrow between each pair and can emphasize one of them.
- `<Card footer={...}>` pins a footer, such as a source, to the card's last row. Cards in a Grid now all span the band's largest row count, so footers line up across columns.
- `<Table widths={[2, 1]} emphasis={[1]}>` styles a table from the theme, sets the column ratio, and emphasizes body rows.
- A slide can take an `id` option, and `<Link to="id">` links to it with the right URL for dev, a mounted base, prerender, and the built file. A click moves there without reloading.
- Speaker notes take a small part of Markdown (headings, lists, paragraphs, strong, emphasis, code), shown with that structure in the presenter view. Plain notes read as before, and HTML in a note stays text.

## 0.5.1

- Nothinig changed in package.

## 0.5.0

- Bump the "dependencies" group with 1 update across multiple ecosystems
- Fix leftovers after removing examples/ and docs/
- Report canvas overflow and reveal Steps in snapshot
- Improve Chrome snapshot launch for containers
- Darken paper and slate text colors to 7:1 contrast
- Allow deck CSS to override Row / Column / Center
- Warn on theme contrast below 7:1 in hinote check
- Add Grid and Card with subgrid-aligned rows
- Add section context, init --diff, type-aware lint, and design guidance
