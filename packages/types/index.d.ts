// Types shared by hinote and the @hinote/* packages. Types only: there is no
// JavaScript, so import them with `import type`.

// Each group holds named tokens. The listed names are the ones hinote's own CSS
// reads; any other name is allowed and becomes a CSS variable the same way.
type Tokens<Known extends string> = { [K in Known]?: string } & {
  [name: string]: string | undefined;
};

export type Theme = {
  colors?: Tokens<"bg" | "fg" | "accent" | "muted" | "surface" | "border">;
  fonts?: Tokens<"base" | "heading" | "mono">;
  typography?: Tokens<"h1" | "h2" | "h3" | "body" | "small" | "code">;
  shadows?: Tokens<"sm" | "md" | "lg">;
  spacing?: Tokens<"unit" | "safe">;
  radius?: string;
};

// What a render function is told about its own slide, so a shared heading can
// read the title once instead of repeating it.
export type SlideContext = {
  title?: string;
  // The `section` of each deck around this slide, outermost first.
  sections: readonly string[];
  // The sections of the whole deck, in order, for a table of contents.
  contents: readonly ContentsEntry[];
  // This slide's place in the whole deck, from 1, as in /3, and how many
  // slides the deck has.
  number: number;
  total: number;
};

// One section of the deck: a run of slides from a nested deck with a `section`.
export type ContentsEntry = {
  // The deck's `section`.
  name: string;
  // The title and id of the section's first slide. <Link to> takes the id,
  // so an entry links only when that slide has one.
  title?: string;
  id?: string;
  // The number of its first slide, as SlideContext.number counts, and how
  // many slides it has, nested sections included.
  first: number;
  count: number;
  // The slide being rendered is in this section.
  current: boolean;
  // Sections of the decks nested inside this one.
  sections: readonly ContentsEntry[];
};

// An error hinote reports as its own: the message, a stable `code` to match
// on, and a `hint` about what to do next, instead of a stack trace. Any Error
// whose `name` is "HinoteError" and that has a string `code` counts, so a
// package can throw one without importing hinote.
export interface HinoteErrorLike extends Error {
  name: "HinoteError";
  code: string;
  hint?: string;
  // 1 for a problem with the deck or files, 2 for a command used wrongly.
  // 1 when left out.
  exitCode?: number;
}

// The browser side: what a page offers its scripts as `window.hinote`. A
// package declares the global itself (`declare const hinote: HinoteClient`)
// rather than importing hinote.

// "presenter" on the presenter view, "view" everywhere else.
export type Role = "view" | "presenter";

// The slide (from 0) and how many of its steps are shown.
export type Position = { slide: number; step: number };

// What hinote.observe reports about one element.
export type Observed = {
  // Its slide is the one shown.
  active: boolean;
  // How many of its steps are shown: of the ones it reserved with
  // `data-hinote-play` (or <Play>), else of its slide's. 0 while inactive.
  step: number;
  // How many steps it has: the ones it reserved, else its slide's.
  steps: number;
};

export type HinoteClient = {
  readonly role: Role;
  // How events reach other pages: through the deck's server, between windows
  // of one browser (pages built for a static host), or not at all (the built file, or a deck
  // without the presenter), where send() only reaches this page.
  readonly sync: "server" | "broadcast" | "none";
  readonly position: Position;
  // Calls `handler` for every event with this name, from this page or another
  // one. "position" is hinote's own: it fires at once with the current
  // position, then on every slide or step change. Returns a function that stops it.
  on(name: string, handler: (data: unknown) => void): () => void;
  on(name: "position", handler: (position: Position) => void): () => void;
  // Calls `setup` with each element matching `selector` on a slide as the
  // slide enters the page, now for the slide on screen and later for each
  // slide the page fetches. The page holds one slide at a time, so a script
  // finds its elements here rather than with document.querySelectorAll. The
  // function `setup` returns, if any, runs when the slide leaves the page.
  // Returns a function that stops it for slides still to come.
  mount(
    selector: string,
    setup: (element: HTMLElement) => void | (() => void),
  ): () => void;
  // Calls `handler` at once, then whenever the element's slide is shown or
  // hidden or one of its steps changes. An element outside the deck, such as
  // in a presenter's preview, is never active. It stops by itself once its
  // slide leaves the page. Returns a function that stops it sooner.
  observe(element: Element, handler: (state: Observed) => void): () => void;
  // Sends an event to every page of the deck, this one included. Pages that
  // do not sync (the built file, or a deck without the presenter) only reach
  // themselves. `data` must survive JSON and stay small (a few KB).
  send(name: string, data?: unknown): void;
  // A pointer position in canvas pixels of the current slide (1080 tall).
  toCanvas(event: { clientX: number; clientY: number }): {
    x: number;
    y: number;
  };
};

// What a component writes into a slide for the hinote CLI, so a package can
// write it without importing hinote:
// - `<script type="module" data-hinote-src="file:///...">` is bundled with
//   the deck's other such files, in one build, and loaded after window.hinote
//   exists (what <Script> writes). An import map names each by that file URL,
//   so code in the page can import the module the server imported. The page
//   runs each script once, when the first slide that carries it enters, so a
//   script sets up its elements with hinote.mount.
//   Only the CLI bundles it; a deck served without it refuses the page.
// - `<script type="module" data-hinote-script="name">code</script>` is code a
//   package built itself. The page keeps the first of each name, at the end
//   of <body> after window.hinote exists, in any server.
// - `data-hinote-step="auto"` is a step, numbered in document order (<Step>).
// - `data-hinote-effect` on a step moves it into place as it fades in.
// - `data-hinote-space="drop"` on a step gives its box back while hidden (<Step space={false}>).
// - `data-hinote-play="auto:N"` reserves the next N steps for the element
//   (<Play>, and <Chart> when it has more than one step); hinote.observe
//   reports them.
// - `data-hinote-morph="name"` moves the element into the one with the same
//   name on the slide shown next (<Morph>). `data-hinote-from` names the box
//   a new element leaves, and `data-hinote-resume` leaves the box this name
//   last had on this slide.
// - `data-hinote-contrast` holds a ContrastCheck as JSON: colors the deck
//   chose for a drawing that must stay apart, which hinote check compares.
export type SlideMarkup = {
  "data-hinote-src": `file:${string}`;
  "data-hinote-script": string;
  "data-hinote-step": "auto" | `${number}`;
  "data-hinote-effect": "up" | "down" | "left" | "right" | "zoom";
  "data-hinote-space": "drop";
  "data-hinote-play": `auto:${number}`;
  "data-hinote-morph": string;
  "data-hinote-from": string;
  "data-hinote-resume": "";
  "data-hinote-contrast": string;
};

// Colors drawn on one background that `hinote check` compares, such as the
// ones a deck passes to <Qr>. `bg` defaults to the slide's background, and a
// color may be any CSS color or `var(--hinote-color-<name>)`; currentColor
// is the theme's text color. check warns when a color in `fg` is below `min`
// against `bg`, when `dark` is set and a color in `fg` is the lighter one,
// and when it cannot tell what a color is.
export type ContrastCheck = {
  // What the warning names, such as `<Qr value="https://example.com">`.
  name: string;
  fg: string[];
  bg?: string;
  min: number;
  dark?: boolean;
};
