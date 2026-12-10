# hinote API

Everything comes from `import { ... } from "hinote"`. Components that need a larger dependency are in packages of their own; `hinote skills` lists their guides.

## Hinote

A deck is a `Hinote`, a Hono app with a route for each slide. It starts with no slides; `.slide()` adds them in order and returns the `Hinote`, so calls chain.

| Call                         | Adds                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `new Hinote(deckOptions?)`   | Nothing yet: a deck with no slides, which answers at `/` with an empty stage                  |
| `.slide(body)`               | A slide                                                                                       |
| `.slide(slideOptions, body)` | A slide with options                                                                          |
| `.slide(child)`              | The slides of another `Hinote`, in its order. Register it as it is; do not map it into slides |
| `.layout(name, component)`   | A layout its slides pick with `layout: name`; see Layouts below                               |

A body is one JSX element, such as `<h1>Hello</h1>` or `<>...</>`, or a function `(slide) => element` that may be `async`. Use a function when the slide reads its context or awaits something. Text, numbers, arrays, `null`, booleans, and promises are refused when `.slide()` is called, with a hint (`slide-shape`); an array would otherwise print with commas between its elements.

The slides are read back from the instance: `app.slides`, in the order they were registered, as `hinote inspect`, `check`, and `snapshot` read them. Hono's `app.routes` is the URL table, not the slide list.

The type parameter is a Hono `Env` with one more key, `Layouts`: `new Hinote<{ Bindings: { DB: D1Database } }>()` types `c.env` as `new Hono<...>()` does, and `Layouts` lists the layouts its slides name (see Layouts). `AnyHinote` is any `Hinote`, such as the deck a server mounts. Only the outermost `Hinote` may set `document`; a nested one that does is refused when it is registered (`deck-option`).

Slide options:

| Option       | Type                                 | Meaning                                                                                                           |
| ------------ | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `id`         | string                               | A name `<Link to>` points at: letters, digits, `_`, `-`; unique in the deck                                       |
| `title`      | string                               | Its title, shown in the presenter's overview. The first slide title becomes the page title when the deck has none |
| `notes`      | string                               | Speaker notes, shown only in the presenter view; a Markdown subset, see below                                     |
| `background` | string                               | CSS background of the slide                                                                                       |
| `class`      | string                               | Class on the slide's `<section>`                                                                                  |
| `theme`      | Theme                                | Tokens for this slide only                                                                                        |
| `transition` | name \| `{ name, duration, easing }` | How it enters; see Transitions below                                                                              |
| `css`        | string \| URL \| array               | CSS for this slide only                                                                                           |
| `pageNumber` | boolean                              | `false` hides the deck's page number on this slide                                                                |
| `layout`     | name \| `false`                      | The layout it is drawn in; `false` for none, even when the deck has a `"default"`                                 |

A body function receives `{ title, sections, contents, number, total }`: its own `title`, the `section` of each `Hinote` around it, outermost first, `contents`, the sections of the whole deck for a table of contents (see `<Contents>`), and `number` and `total`, its place in the deck from 1, as in `/3`, and how many slides there are. A shared heading can read them instead of repeating the title in the options and the body:

```tsx
const Heading = ({ title, sections }: SlideContext) => (
  <h2>{[...sections, title].join("　")}</h2>
);
const results = new Hinote({ section: "実験1-1" });
results.slide({ title: "結果" }, (slide) => (
  <Column>
    <Heading {...slide} />
  </Column>
));
export default results;
```

### Layouts

A layout is the frame a kind of slide shares, such as a title slide, a section divider, or a slide of code, so a slide picks one by name instead of importing and wrapping a component. Register each with `.layout(name, component)` on the deck; the chain adds the name to the type, so `layout: "titel"` is a type error.

```tsx
import { Center, Column, Hinote, type LayoutProps } from "hinote";

const Title = ({ children, slide }: LayoutProps) => (
  <Center>
    <h1>{slide.title}</h1>
    {children}
  </Center>
);
const Content = ({ children, slide }: LayoutProps) => (
  <Column>
    <h2>{slide.title}</h2>
    {children}
  </Column>
);

export default new Hinote({ document: { title: "Talk" } })
  .layout("title", Title)
  .layout("default", Content)
  .slide({ title: "Talk", layout: "title" }, <p>Name, date</p>)
  .slide(
    { title: "Results" },
    <p>Every slide without a layout gets "default".</p>,
  )
  .slide({ layout: false }, <img src="./full.png" />);
```

- A layout receives the slide's body as `children` and its context as `slide` (the `{ title, sections, contents, number, total }` a body function receives). It may be `async`.
- A slide with no `layout` is drawn in `"default"` when one is registered, and as it is when none is. `layout: false` is drawn as it is either way.
- A deck that registers no layouts draws every slide as before.
- A nested `Hinote` gets the layouts of the `Hinote`s around it when its slides are drawn, so it registers none of its own; it declares their names in its type. Keep the layouts in a module both files import:

```tsx
// layouts.tsx
export const layouts = { title: Title, default: Content };
export type Layouts = typeof layouts;

// results.tsx
export default new Hinote<{ Layouts: Layouts }>({ section: "Results" }).slide(
  { title: "Results", layout: "title" },
  <p>…</p>,
);
```

- The nearest `Hinote` with a name wins: a nested one may register its own `"default"` for its slides, as its `theme` and `css` win over the deck's.
- A name no `Hinote` around the slide registered is an error when the slide is drawn (`layout`), with the nearest registered name in its hint. A name registered twice on one `Hinote` is an error at once.
- A layout is drawn inside the slide, so a custom running head or footer it draws moves with the slide on a `"slide"` or `"zoom"` transition; wrap the box that holds it in a `<Morph>` (`<Morph name="footer"><footer>…</footer></Morph>`) to keep it in place. `<SectionBar>`, `<SectionDots>`, and `<Progress>` stay in place on their own, as the deck's page number does; pass `morph={false}` to let one move with the slide, or `morph="name"` when the same component appears more than once on a slide.

### hinote() middleware

The HTML around a slide is Hono middleware of its own, `hinote(options)`, which every `Hinote` runs with the options it was given. In a plain Hono app it gives `c.render(body, slideOptions?)`, as Hono's `jsxRenderer` does: one slide as a page that opens by itself, with the `document`, `theme`, `transition`, and `css` passed to `hinote()`.

```tsx
import { hinote } from "hinote";
import { Hono } from "hono";

const app = new Hono()
  .use(hinote({ document: { title: "Status", lang: "ja" } }))
  .get("/status", (c) =>
    c.render(<h1>All systems go</h1>, { title: "Status" }),
  );
```

- A slide drawn this way is slide 1 of 1. What needs the other slides of a deck needs a `Hinote`: `<Contents>` is an error there (`render-alone`), and a `<Link to>` finds only the slide's own `id`.
- `hinote()` takes no `section`, which names part of a `Hinote`'s slides. `c.render()` takes one slide, not a `Hinote`; mount a `Hinote` with `app.route()`.
- `c.var.document` holds the document. A `hinote({ document })` in front of a mounted `Hinote` wins over the deck's own, for the requests it sees, so a server can set `lang` per request; the deck draws each document it is given once and keeps it.

### Transitions

`transition` is one of `"none"` (default), `"fade"`, `"slide"` (the next slide pushes in from the right), `"slide-up"` (from below), `"zoom"` (the old slide grows and fades past, the next one grows into place), or `"wipe"` (the next slide is revealed from the right edge over the old one). Going back runs a transition the other way. `{ name: "zoom", duration: 600, easing: "ease-out" }` sets its own timing: `duration` in milliseconds (0.35 s by default) and `easing` a CSS easing function (`ease` by default). The slide entering decides, so a slide's own transition wins over the deck's. Transitions use the View Transitions API; a browser without it, and a reader who prefers reduced motion, gets an instant change.

Notes are plain text with a small part of Markdown: `#` headings, `-` / `*` / `+` and `1.` lists, blank lines between paragraphs, and `**strong**`, `*em*`, and `` `code` `` inside a line. Notes without any of that look as before, line breaks included. HTML in a note is shown as text and never runs. `inspect --json` returns the note string as written.

Deck options, for `new Hinote(...)`: `section` (a name its slides receive in `sections`), `theme`, `transition`, and `css`, which a nested `Hinote` lends to its slides and a slide's own win over, and `document`, which only the outermost `Hinote`, the one `deck.tsx` exports, may set. A nested `Hinote` with `document` is a type error, and an error (`deck-option`) when it is registered. `section` and `document` are not slide options: `.slide({ section })` is an error whose hint points at `new Hinote({ section })`.

```tsx
const app = new Hinote({
  document: { title: "Talk", lang: "ja", pageNumber: true },
  theme,
  css,
});
app.slide(cover);
app.slide(results);
export default app;
```

`document` holds what the page has once: `title` (the page title; the first slide title when omitted), `lang` (a language tag such as `"ja"` or `"ja-JP"`; `<html>` has no `lang` when it is omitted; when its primary subtag is `ja`, slide text breaks between phrases with `word-break: auto-phrase`, while `pre` and `code` keep normal breaking), `aspect` (`"16:9"` default, `"4:3"`, or any `"W:H"`), `pageNumber` (`true` paints `n / total` in the order of the deck; it stays where it is while a transition moves the slide, and only the number changes), `trailingSlash` (`true` serves slides and the presenter with trailing slashes, `/2/` and `/presenter/2/`, redirects slashless slide requests with 301, and makes `hinote build` write `2/index.html` and `presenter/2/index.html`), and `assets` (directories outside the deck directory, resolved relative to the deck file's directory, whose files slides and CSS may load by relative path; `build` copies them into `_hinote/assets/` and rewrites HTML and CSS references, `dev` serves them, and `check` reports references outside the deck directory and `document.assets` as `outside-asset`). An unknown option, in the deck or in `document`, is an error.

## Components

- `<Step as="li" at={2} class="x">` reveals on a key press. Without `at`, steps count 1, 2, 3 in document order, also inside async components. Hidden steps keep their space (`opacity: 0`, `visibility: hidden`) and fade in over 0.2 s. `space={false}` gives that space back (`display: none`); the key that shows or hides it moves each `<Morph>` still on the slide into the new layout. It takes no `effect`, since there is no box to fade, and a hand-written step takes `data-hinote-space="drop"`. `effect` adds motion to the fade: `"up"`, `"down"`, `"left"`, and `"right"` move it 0.6 em that way into place, and `"zoom"` grows it from 85 %. They use CSS `translate` and `scale`, so an inline element such as `<Step as="span">` only fades; give it `display: inline-block` to move. A hand-written step takes the same `data-hinote-effect="up"`. `→` reveals the next step, then moves on; `←` hides them in reverse, and from the first step lands on the previous slide with every step shown. Printing and `snapshot` show every step; `transition` does not animate steps, and nothing animates under reduced motion.
- `<Morph name="title"><h1>…</h1></Morph>` names the one element inside, an HTML element or a component's such as `<Card>`, `<Code>`, or `<D2>`, so it moves and resizes into the element of the same name on the slide or scene you go to, as Keynote's Magic Move does, while the rest follows the transition. It adds no element of its own: the wrapped element keeps its place in the layout, and a Grid still counts a Card inside it. It pairs only elements shown on both sides, so one in a step or scene not yet revealed is left out. Pairs morph even when the slide's transition is `"none"`. A key that shows or hides a `<Step space={false}>` does the same for every name still on screen. The element itself is what moves, so name the box you see, not a full-width wrapper: a block `<div>` around a small picture morphs as a wide strip. `from="source"` is for a new element: it leaves the previous slide or scene's `source` box. Several elements may name one source, and that source may also move under its own name. `resume` leaves the box this name last had on this slide, when the previous scene did not have it. With both, `from` is used when that element is in the previous scene, and `resume` when it is not. Names are letters, digits, `_`, and `-`. A name may be shared only by the scenes of one `<States>`, since only one of those is showing. The same name anywhere else on the slide, including in another `<States>`, is an error even when the keys would not show both at once. A `from` that is not a name or is the same as `name`, or a Morph around text, nothing, or more than one element (a component that renders several counts as several), is an error when it renders. Wrapping a Grid names the Grid itself; its Cards keep their rows. A hand-written element takes the same `data-hinote-morph="title"`, and `data-hinote-from` or `data-hinote-resume` when it leaves another box. Under reduced motion or without the View Transitions API the slide changes at once.
- `<States>` replaces one arrangement with the next on a key press, and the slide stays one slide: the overview, the page number, and the notes stay put. Each child is a scene. The first is showing; each following child is the next key. A scene adds no box (`display: contents`), and a hidden scene takes no space, unlike a `<Step>` that keeps its space. `<Step space={false}>` does this for one piece of the same tree; `<States>` is an arrangement that is not that tree with a piece added or removed. Elements move between scenes with `<Morph>`, including `from` and `resume`. A `<Step>`, `<Play>`, or `<States>` inside a scene is an error: that key is another scene. Printing and `snapshot` show the last scene. Under reduced motion, or without the View Transitions API, the scene changes at once.
- `<Play count={2} class="x">` takes the next steps in document order for code in the page to play, such as a chart that changes at each, and hides nothing. Its script reads them with `hinote.observe`. The element carries `data-hinote-play="auto:N"`, which `<Chart>` writes for itself.
- `<Center>`, `<Row>`, `<Column>` take `gap` (a number is multiples of `spacing.unit`, or a CSS length), `align`, `justify`, and `class`, which goes after `.hinote-row` / `.hinote-column` / `.hinote-center` on the element. Props become `--hinote-gap` / `--hinote-align` / `--hinote-justify`; the flex rules sit on `.hinote-row` / `.hinote-column` / `.hinote-center` in `@layer hinote`, so deck or slide CSS can override them without `!important`.
- `<Link to="method">Method</Link>` links to the slide whose `id` option is `"method"`, wherever it is, including inside a nested `Hinote`, so the link survives slides being added before it. The href is that slide's route relative to the deck root, which the page names in `<base href>` (`3` for `/3`, `presenter/3` on presenter pages, and so under a mount such as `/talk` or a static host's path), or `#3` in the single file. A plain click moves there without reloading; a modified or middle click opens it in a new tab. `target` and `rel` go on the `<a>` as written: `<Link to="method" target="_blank">` opens the slide in a new tab on a plain click too. Two slides with one id, or a link to an id no slide has, is an error when the deck renders.
- `<Contents slide={slide} />` lists the sections of the whole deck, each nested `Hinote` with a `section`, in order, so a table of contents needs no list of its own and follows the deck when a section is added. Each entry is the section name (`.hinote-contents-name`) and the title of its first slide (`.hinote-contents-title`), and links to that slide when it has an `id`, as `<Link>` does; without one the entry is text. Sections nested inside sections are a nested list; `depth={1}` lists only the outermost. `skipCurrent` leaves out the section the slide is in, the innermost one, such as the section a contents page sits in itself. The section the slide is in is `li.is-current` with `aria-current="true"` (an accent name), so the same component shows where the talk is on a slide inside a section. The markup is `nav.hinote-contents > ol > li.hinote-contents-item > .hinote-contents-entry`, styled in `@layer hinote`; `class` goes on the `nav`. Two nested `Hinote`s with one `section` next to each other are one entry. For markup of your own, read `slide.contents`: entries of `{ name, title?, id?, first, count, current, sections }`, where `first` is the number of the section's first slide and `count` how many slides it has, nested sections included.
- `<SectionBar slide={slide} />`, `<SectionDots slide={slide} />`, and `<Progress slide={slide} />` show where the talk is, for a running head or footer. SectionBar puts the outermost sections in a row (`nav.hinote-section-bar`), each linked to its first slide when that slide has an `id`, the current one `li.is-current` in accent. SectionDots draws one dot for each slide of the innermost section the slide is in (`ol.hinote-section-dots`), this slide's `li.is-current` filled, and nothing outside every section. Progress is a bar (`.hinote-progress`, `role="progressbar"`) filled to `number / total` through `--hinote-progress`, with a tick (`.hinote-progress-tick`, at `--hinote-at`) where each outermost section after the first slide starts. They stay in place while a slide transition moves the slide, as the page number does, without needing `<Morph>`; pass `morph={false}` to let one move with the slide, or `morph="name"` (letters, digits, `_`, `-`) when the same component appears more than once on a slide. They take `class`, and their rules are in `@layer hinote`.
- `<Cite source="knuth" />` writes a citation such as `[1]`, and `<References sources={sources} />` lists the sources the deck cites, as `[1] …`, `[2] …`. `sources` is an object of sources by name, each a string or JSX: `{ knuth: "Knuth, Structured Programming with go to Statements, 1974.", vaswani: <>Vaswani et al., <i>Attention Is All You Need</i>, 2017.</> }`. Keep it in one module and import it where the list goes. Numbers count from 1 in the order the deck first cites each source, across slides and nested `Hinote`s, so citing a source again gives it the same number; `<Cite source={["knuth", "vaswani"]} />` writes `[1, 2]`. The list shows only the cited sources, in that order, wherever `<References>` is; a source never cited stays out of sight. Names are letters, digits, `_`, `-`, `.`, and `:`. Citing a name `<References>` does not have is an error when the deck renders. `.hinote-cite` and `.hinote-references` live in `@layer hinote`, and the list number is `.hinote-references>li::before`, so deck CSS can restyle them without `!important`.
- `<Flow emphasis={2} gap={2}>` lays its children out in a row as boxes (`.hinote-flow-box`) with an arrow (`.hinote-flow-arrow`) between each pair, so two boxes and three boxes are the same component. `emphasis` is the box to emphasize, counted from 1 (`.is-emphasis`, an accent border). The arrow is `.hinote-flow-arrow::before` content; arrows, boxes, and emphasis live in `@layer hinote`, so deck CSS can restyle them without `!important`.
- `<Table widths={[2, 1, 1]} emphasis={[2]}>` wraps ordinary `<thead>` / `<tbody>` / `<tr>` markup. `widths` is the column ratio: one `<col>` per number, each with `--hinote-column-width` as a percentage, and a fixed table layout. `emphasis` lists body rows to emphasize, counted from 1 and skipping `thead` (`tr.is-emphasis`: surface background, bold, an accent bar). Without either prop the table still gets theme borders and padding. Every rule is in `@layer hinote`, so deck CSS such as `.hinote-table col:first-child{width:50%}` overrides it without `!important`. A row number the table does not have, or a width that is not positive, is an error.
- `<Grid columns={2} gap={3}>` sets the column track count (`--hinote-grid-columns`) and gap. `<Card span={2}>` is one cell: each child is a row (`.hinote-card-cell`). Cards use `grid-template-rows: subgrid` so a band of cards shares heading/body row heights. `<Card footer={<small>Source</small>}>` adds one more row (`.hinote-card-footer`) that is always the card's last; every Card in a Grid spans the most rows any of them has (`--hinote-grid-rows`), so footers line up across columns however long the bodies are. A component that wraps a Card is not counted, so put Cards directly in the Grid, in a `<Morph>`, or in a `<States>` scene when footers must align. `<States>` adds no box, and the span is the most rows any Card in any scene takes, not the sum of the scenes. Chrome for `.hinote-grid` / `.hinote-card` lives in `@layer hinote` (surface, border, radius, cell padding from spacing tokens); deck CSS can restyle without `!important`.
- `<Script module={x} />` puts a client module on the page, imported with a relative path: `import x from "./x.client.tsx"`, a file that exports `clientModule(import.meta.url, (hinote) => { ... })` (see `--ref client`). `<Script src="/js/built.js" />` loads a script you built yourself.

## Theme

```ts
import { themes } from "hinote";

// themes.ink (default dark), themes.paper (warm light), themes.slate (cool light)
new Hinote({ theme: themes.paper });
```

```ts
{
  colors: { bg, fg, accent, muted, surface, border, ...yours },
  fonts: { base, heading, mono },
  typography: { h1, h2, h3, body, small, code },
  shadows: { sm, md, lg },
  spacing: { unit, safe },
  radius: "12px",
}
```

Each token becomes a CSS variable: `colors.bg` is `--hinote-color-bg`, `typography.h1` is `--hinote-text-h1`, `fonts.mono` is `--hinote-font-mono`, `shadows.md` is `--hinote-shadow-md`, `spacing.unit` is `--hinote-space-unit`, `spacing.safe` is `--hinote-space-safe`, `radius` is `--hinote-radius`. hinote's own styles read the names above except `shadows`. `spacing.safe` defaults to `unit × 6` and is both the slide padding and the safe-area inset that `hinote snapshot` warns about. Padding set in deck CSS does not change it, so set `spacing.safe` to match. Lists use `body`. Names of your own work the same way. A preset leaves unset tokens at the default. A nested `Hinote`'s or slide's theme sets only the tokens it names. Put `data-hinote-bleed` on an element (and its contents) to skip overflow and safe-area reports for intentional full-bleed.

## CSS

- `css` takes text (usually `import style from "./style.css" with { type: "text" }`), a file URL (`new URL("./style.css", import.meta.url)`, needs a file system), or an array of them.
- Selectors are scoped to the slides it belongs to; `&` is the slide's `<section>`.
- Layers: hinote defaults < the outermost `Hinote` < a nested `Hinote` < slide, regardless of specificity.
- `@import` is refused; pass several files in an array. `@keyframes`, `@font-face`, and similar rules work anywhere in the file.
- Without `with { type: "text" }` the import is an object, which hinote refuses with a hint. The CLI, Bun, esbuild, and Wrangler all read the attribute.
- `url()` resolves from the deck file's directory. Deck CSS never reaches the presenter panel.
