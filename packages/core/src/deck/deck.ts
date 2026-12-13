import { fnv1a } from "@hinotejs/shared";
import type { ContentsEntry, Theme } from "@hinotejs/types";
import { type Context, type Env, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { JSX } from "hono/jsx/jsx-runtime";
import { disableSSG, isSSGContext } from "hono/ssg";
import { streamSSE } from "hono/streaming";
import { appendTrailingSlash } from "hono/trailing-slash";
import { validator } from "hono/validator";

import { baseHref, rootRoute, slideRoute } from "../client/location.ts";
import type { Role } from "../client/player.ts";
import { citationOrder, numberCitations } from "../components/cite.tsx";
import { fileImports } from "../components/script.tsx";
import { HinoteError } from "../errors.ts";
import { isPlainObject } from "../guards.ts";
import { didYouMean } from "../suggest.ts";
import { contentsAt, outline } from "./contents.ts";
import { type CssInput, type CssSource, parseCss } from "./css.ts";
import type { StyleLayer } from "./css.ts";
import { syncHub } from "./hub.ts";
import { presenter } from "./presenter.ts";
import { sync } from "./sync.ts";
import {
  CLIENT_SCRIPT,
  type DeckInput,
  drawDeck,
  type Drawing,
  type DrawnDeck,
  singlePage,
  slideBody,
  slidePage,
  type Sync,
} from "./render.ts";
import {
  type Layout,
  type LayoutScope,
  parseSlideOptions,
  type Slide,
  type SlideOptions,
  type SlideRender,
} from "./slide.ts";
import { mergeTheme, parseTheme } from "./theme.ts";
import { parseTransition, type Transition } from "./transition.ts";

export type Aspect = "16:9" | "4:3" | `${number}:${number}`;

// What the HTML document has once: only the top-level deck, the one deck.tsx
// exports, may set it.
export type DocumentOptions = {
  // Document title. Defaults to the first slide title.
  title?: string;
  // Document language, such as "ja" or "ja-JP". `<html>` has no `lang` when
  // this is omitted.
  lang?: string;
  // Canvas ratio, "16:9" by default.
  aspect?: Aspect;
  // `n / total` on each slide, counted after nested decks are flattened. A
  // slide can hide its own with `pageNumber: false`.
  pageNumber?: boolean;
  // Directories outside the deck directory whose files slides and CSS may load
  // by relative path, resolved relative to the deck file's directory.
  assets?: readonly string[];
  // Serve slides with trailing slashes (`/2/`, `/presenter/2/`), write
  // `2/index.html` in static builds, and redirect slashless slide URLs.
  trailingSlash?: boolean;
};

export type DeckOptions = {
  // Set once, on the top-level deck.
  document?: DocumentOptions;
  // A name for this deck's part of the talk. Each slide's render function
  // receives it in `sections`.
  section?: string;
  // The rest apply to this deck's slides. A nested deck's win over the decks
  // around it, and a slide's own win over both.
  theme?: Theme;
  // How slides enter, "none" by default.
  transition?: Transition;
  // CSS for every slide in this deck, whatever its selectors.
  css?: CssInput;
};

// What hinote() takes: the options of the HTML around a slide. `section`
// names part of a Hinote's slides, so it stays on `new Hinote()`.
export type HinoteOptions = Omit<DeckOptions, "section">;

declare module "hono" {
  interface ContextVariableMap {
    document?: DocumentOptions;
  }
  interface ContextRenderer {
    (body: SlideBody, options?: SlideOptions): Response | Promise<Response>;
  }
}

export type Canvas = { width: number; height: number };

type DeckIndex = {
  // Where each slide is in the whole deck.
  indices: ReadonlyMap<Slide, number>;
  sections: ReturnType<typeof outline>;
  targets: ReadonlyMap<string, number>;
};

// A Hono `Env` with the layouts the deck's slides may name. A nested Hinote
// declares the layouts it uses, `new Hinote<{ Layouts: Layouts }>()`, and
// gets them from the Hinote it is registered in when its slides are drawn,
// as a Hono sub-app declares the `Variables` its parent's middleware sets.
export type HinoteEnv = Env & {
  Layouts?: Readonly<Record<string, Layout>>;
};

// oxlint-disable-next-line typescript/no-explicit-any
export type AnyHinote = Hinote<any>;

type LayoutName<E> = E extends { Layouts: infer L } ? keyof L & string : never;

export type SlideOptionsOf<E> = Omit<SlideOptions, "layout"> & {
  layout?: LayoutName<E> | false;
};

// What a slide shows: one JSX element, or a function that returns what to
// show, for a slide that reads its SlideContext or awaits something.
export type SlideBody = JSX.Element | SlideRender;

// Slides are laid out on a canvas 1080 pixels tall and scaled to fit the window.
const CANVAS_HEIGHT = 1080;
const PING_MS = 5000;
// Sync messages are small JSON objects; anything larger is not from a hinote page.
const MAX_MESSAGE_BYTES = 4096;

type SyncPost = { channel: string; from: string; message: object };

function isSyncPost(body: unknown): body is SyncPost {
  return (
    typeof body === "object" &&
    body !== null &&
    "channel" in body &&
    typeof body.channel === "string" &&
    "from" in body &&
    typeof body.from === "string" &&
    "message" in body &&
    typeof body.message === "object" &&
    body.message !== null
  );
}

// The files every page of a deck shares, as routes from the deck root. The
// query names the version, so a browser that kept an older copy fetches again.
const STYLESHEET = "_hinote/deck.css";
const RUNTIME = "_hinote/client.js";

const RUNTIME_HREF = `${RUNTIME}?v=${fnv1a(CLIENT_SCRIPT).toString(36)}`;

// Hashed once per drawing, however many pages link it.
const stylesheets = new WeakMap<DrawnDeck, string>();

function stylesheetHref(drawn: DrawnDeck): string {
  let href = stylesheets.get(drawn);
  if (href === undefined) {
    href = `${STYLESHEET}?v=${fnv1a(drawn.css).toString(36)}`;
    stylesheets.set(drawn, href);
  }
  return href;
}

// The promise `make` gives for `key`, made once. One that fails is forgotten,
// so the next call tries again.
function cached<K, V>(
  cache: Map<K, Promise<V>>,
  key: K,
  make: () => Promise<V>,
): Promise<V> {
  let value = cache.get(key);
  if (!value) {
    value = make();
    cache.set(key, value);
    value.catch(() => cache.delete(key));
  }
  return value;
}

const ASPECT = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/;
// A short language tag: "ja", "en", "ja-JP", "zh-Hans". Not free text.
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

function isAspect(value: string): value is Aspect {
  return ASPECT.test(value);
}

export function parseAspect(aspect: string): Canvas {
  const match = ASPECT.exec(aspect);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!match || !(width > 0) || !(height > 0))
    throw new HinoteError(
      `aspect "${aspect}" must look like "16:9" with two positive numbers.`,
    );
  return {
    width: Math.round((CANVAS_HEIGHT * width) / height),
    height: CANVAS_HEIGHT,
  };
}

const OPTION_KEYS = new Set([
  "document",
  "section",
  "theme",
  "transition",
  "css",
]);

const DOCUMENT_KEYS = new Set([
  "title",
  "lang",
  "aspect",
  "pageNumber",
  "assets",
  "trailingSlash",
]);

type ParsedDeckOptions = Omit<DeckOptions, "css"> & {
  css?: readonly CssSource[];
};

function parseDocument(value: unknown): DocumentOptions {
  if (!isPlainObject(value))
    throw new HinoteError('Deck option "document" must be an object.');
  for (const key of Object.keys(value)) {
    if (key === "presenter")
      throw new HinoteError(
        'Document option "presenter" is gone: the environment turns the presenter on.',
        {
          code: "deck-option",
          hint: "Remove it, and run the deck with HINOTE_PRESENTER=1 where it should serve the presenter view, or put presenter({ enabled: true }) in front of it in a server of your own. hinote dev sets HINOTE_PRESENTER on localhost.",
        },
      );
    if (!DOCUMENT_KEYS.has(key))
      throw new HinoteError(`Unknown document option "${key}".`, {
        hint: didYouMean(key, [...DOCUMENT_KEYS]),
      });
  }
  const string = (key: string) => {
    const option = value[key];
    if (option !== undefined && typeof option !== "string")
      throw new HinoteError(`Document option "${key}" must be a string.`);
    return option;
  };
  const boolean = (key: string) => {
    const option = value[key];
    if (option !== undefined && typeof option !== "boolean")
      throw new HinoteError(`Document option "${key}" must be true or false.`);
    return option;
  };
  const options: DocumentOptions = {};
  const title = string("title");
  if (title !== undefined) options.title = title;
  const lang = string("lang");
  if (lang !== undefined) {
    if (!LANGUAGE.test(lang))
      throw new HinoteError(
        'Document option "lang" must be a language tag like "ja" or "ja-JP".',
      );
    options.lang = lang;
  }
  const aspect = string("aspect");
  if (aspect !== undefined) {
    parseAspect(aspect);
    if (isAspect(aspect)) options.aspect = aspect;
  }
  const pageNumber = boolean("pageNumber");
  if (pageNumber !== undefined) options.pageNumber = pageNumber;
  if (value.assets !== undefined) {
    if (
      !Array.isArray(value.assets) ||
      value.assets.some(
        (item) => typeof item !== "string" || item.trim() === "",
      )
    )
      throw new HinoteError(
        'Document option "assets" must be an array of non-empty directory paths.',
      );
    options.assets = [...value.assets];
  }
  const trailingSlash = boolean("trailingSlash");
  if (trailingSlash !== undefined) options.trailingSlash = trailingSlash;
  return options;
}

export function parseDeckOptions(
  value: Record<string, unknown>,
): ParsedDeckOptions {
  for (const key of Object.keys(value)) {
    if (!OPTION_KEYS.has(key))
      throw new HinoteError(`Unknown deck option "${key}".`, {
        // An option of the document, written beside it, is found there too.
        hint: didYouMean(
          key,
          [...OPTION_KEYS],
          [...DOCUMENT_KEYS].map((k) => `document.${k}`),
        ),
      });
  }
  const options: ParsedDeckOptions = {};
  if (value.document !== undefined)
    options.document = parseDocument(value.document);
  if (value.section !== undefined) {
    if (typeof value.section !== "string")
      throw new HinoteError('Deck option "section" must be a string.');
    options.section = value.section;
  }
  if (value.theme !== undefined)
    options.theme = parseTheme(value.theme, "deck theme");
  if (value.transition !== undefined)
    options.transition = parseTransition(
      value.transition,
      'Deck option "transition"',
    );
  if (value.css !== undefined)
    options.css = parseCss(value.css, 'Deck option "css"');
  return options;
}

// Duck-typed because `hinote dev` loads the deck with its own bundled copy of hinote.
export function isDeck(value: unknown): value is AnyHinote {
  return (
    isPlainObject(value) &&
    value.kind === "deck" &&
    Array.isArray(value.slides) &&
    typeof value.fetch === "function"
  );
}

// A JSX element, as Hono's jsx() makes it. Duck-typed, since a deck and the
// components it uses may each bring their own copy of Hono.
function isElement(value: unknown): boolean {
  return isPlainObject(value) && "tag" in value && "props" in value;
}

// An object written as options, `{ title: "x" }`: not an element, a Hinote, a
// promise, or a slide read from a Hinote, which are objects too.
function isOptions(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value) || value.kind === "slide") return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isBody(value: unknown): value is SlideBody {
  return typeof value === "function" || isElement(value);
}

// A body becomes a render function. An element is drawn as it is, each time
// a kind of page is drawn.
function renderOf(body: SlideBody): SlideRender {
  return typeof body === "function" ? body : () => body;
}

const SHAPE_HINT =
  "Pass one JSX element or a function: app.slide(<h1>Title</h1>), app.slide({ title }, (slide) => <h1>{slide.title}</h1>).";

// What is wrong with a value given as a slide, said in terms of the fix.
function shapeError(value: unknown, position: string): HinoteError {
  const hint = Array.isArray(value)
    ? value.some(
        (item) =>
          isDeck(item) || (isPlainObject(item) && item.kind === "slide"),
      )
      ? "Register each nested Hinote itself, app.slide(section), not an array of them or of their slides."
      : "A slide shows one element. Wrap several in a fragment: app.slide(<>...</>)."
    : typeof value === "string" || typeof value === "number"
      ? "Put text in an element: app.slide(<p>text</p>)."
      : value instanceof Promise
        ? "Pass an async function instead of its promise: app.slide(async () => <p>{await load()}</p>)."
        : isPlainObject(value) && value.kind === "slide"
          ? "Register the nested Hinote itself, app.slide(section), not the slides read from it."
          : SHAPE_HINT;
  return new HinoteError(
    `.slide() expects a JSX element, a function, or a Hinote${position}.`,
    { code: "slide-shape", hint },
  );
}

// The slides one `.slide()` call adds. The count of arguments decides first:
// an options object is a plain object, and so are an element and a Hinote.
function slidesOf(args: readonly unknown[]): readonly Slide[] {
  const [first, second] = args;
  if (args.length === 1) {
    if (isBody(first))
      return [{ kind: "slide", options: {}, render: renderOf(first) }];
    if (isDeck(first)) return nestedSlides(first);
    if (isOptions(first))
      throw new HinoteError(".slide() got options and no body.", {
        code: "slide-shape",
        hint: 'Put the body after the options: app.slide({ title: "Results" }, <h1>Results</h1>).',
      });
    throw shapeError(first, "");
  }
  if (args.length === 2) {
    if (isBody(first) || isDeck(first))
      throw new HinoteError(
        ".slide() takes its options first, then the body.",
        {
          code: "slide-shape",
          hint: isDeck(first)
            ? "A nested Hinote is registered alone, app.slide(section); give it options with new Hinote({ ... })."
            : 'Write app.slide({ title: "Results" }, <h1>Results</h1>).',
        },
      );
    if (isOptions(first)) {
      const options = parseSlideOptions(first);
      if (isBody(second))
        return [{ kind: "slide", options, render: renderOf(second) }];
      throw shapeError(second, " after its options");
    }
  }
  throw new HinoteError(
    ".slide() takes a body, options and a body, or a nested Hinote.",
    { code: "slide-shape", hint: SHAPE_HINT },
  );
}

// A nested Hinote lends its theme, transition, and CSS to its slides; a
// slide's own still wins. Its section is on its slides already.
function nestedSlides(deck: AnyHinote): Slide[] {
  if (deck.config.document)
    throw new HinoteError(
      'A nested Hinote sets "document", which only the outermost one can set.',
      {
        code: "deck-option",
        hint: 'Move it to the Hinote that deck.tsx exports. A nested Hinote takes "section", "theme", "transition", and "css".',
      },
    );
  const { theme, transition, css } = deck.config;
  if (!theme && !transition && !css) return [...deck.slides];
  const layer: StyleLayer | undefined = css && { sources: css };
  return deck.slides.map((slide) => {
    const options = { ...slide.options };
    if (theme) options.theme = mergeTheme(theme, slide.options.theme);
    options.transition ??= transition;
    const styles = layer ? [layer, ...(slide.styles ?? [])] : slide.styles;
    return { ...slide, options, styles };
  });
}

// One slide drawn as the single file is, with nothing of a deck around it:
// it is slide 1 of 1, and the sections of other slides are not there to list.
async function renderAlone(
  config: ParsedDeckOptions,
  slide: Slide,
): Promise<string> {
  const { document } = config;
  const place = {
    get contents(): ContentsEntry[] {
      throw new HinoteError(
        "<Contents> lists the sections of a Hinote's slides, and c.render() draws one slide alone.",
        {
          code: "render-alone",
          hint: "Register the slide on a Hinote, new Hinote().slide(...), for a table of contents.",
        },
      );
    },
    number: 1,
    total: 1,
  };
  const id = slide.options.id;
  const numbered = document?.pageNumber === true;
  return singlePage(
    await drawDeck(
      {
        slides: [slide],
        targets: new Map(id === undefined ? [] : [[id, 0]]),
        place: () => place,
        body: (drawn) => slideBody(drawn, place),
        theme: config.theme,
        title: document?.title,
        lang: document?.lang,
        canvas: parseAspect(document?.aspect ?? "16:9"),
        transition: config.transition,
        css: config.css,
        pageNumbers: numbered ? [1] : undefined,
        pageCount: numbered ? 1 : undefined,
      },
      "static",
    ),
  );
}

// The slide a c.render() call draws, checked as .slide() checks it.
function aloneSlide(body: unknown, options: unknown): Slide {
  if (isDeck(body))
    throw new HinoteError("c.render() draws one slide, not a Hinote.", {
      code: "slide-shape",
      hint: 'Mount the Hinote instead: app.route("/talk", deck).',
    });
  const [slide] = slidesOf(options === undefined ? [body] : [options, body]);
  if (slide === undefined) throw shapeError(body, "");
  return slide;
}

/**
 * The HTML around a slide, as Hono middleware: `c.render(body, options?)`
 * answers with one slide as a page that opens by itself, with the theme, CSS,
 * and `document` given here, and `c.var.document` holds the document. A slide
 * drawn this way is slide 1 of 1; what needs the other slides of a deck, such
 * as `<Contents>`, needs a Hinote. Every Hinote runs one with its own options;
 * a `document` set in front of a mounted Hinote wins over the deck's.
 */
export function hinote(options: HinoteOptions = {}): MiddlewareHandler {
  if (!isPlainObject(options))
    throw new HinoteError("hinote() takes an options object.", {
      code: "deck-option",
      hint: 'Write hinote({ document: { title: "Talk" } }).',
    });
  if ("section" in options)
    throw new HinoteError('hinote() takes no "section".', {
      code: "deck-option",
      hint: "A section names part of a Hinote's slides: new Hinote({ section }).",
    });
  const config = parseDeckOptions(options);
  return async (c, next) => {
    c.set("document", c.var.document ?? config.document);
    c.setRenderer(async (body, slideOptions) =>
      c.html(
        await renderAlone(
          { ...config, document: c.var.document },
          aloneSlide(body, slideOptions),
        ),
        200,
        { "cache-control": "no-store" },
      ),
    );
    await next();
  };
}

// A deck is a Hono app with a route for each slide: `/1`, `/2`, `/3`, and, with
// the presenter, `/presenter/1`, `/presenter/2`. The root answers with the
// first slide. It starts with no slides; each slide registered adds its
// routes, in the order slides are registered. Each route answers with that
// slide alone, so middleware in front of the deck sees every slide that is
// opened, and the page fetches the next slide from its route. `hinote dev`
// serves it, `hinote build` writes every route out as a file, and a server of
// your own on any runtime that runs Hono can mount it with
// `app.route("/talk", deck)`.
//
// `E` is a Hono `Env`, passed on to Hono, with the layouts its slides may
// name (see HinoteEnv). Only the outermost Hinote sets `document`; a nested
// one that sets it is refused when it is registered.
export class Hinote<E extends HinoteEnv = {}> extends Hono<E> {
  readonly kind = "deck";
  readonly config: ParsedDeckOptions;
  // Set by `hinote dev`: pages listen for reloads even without the presenter.
  live = false;
  // Where the browser finds each file a slide imports by its file URL, such
  // as a <Script> file or a chart module, once a build of your own bundled
  // it: { [new URL("./poll.client.ts", import.meta.url).href]:
  // "/assets/poll.js" }. Every page carries it as its import map. The hinote
  // CLI writes its own.
  importMap?: Readonly<Record<string, string>>;
  readonly #slides: Slide[] = [];
  readonly #layouts = new Map<string, Layout>();
  readonly #drawn = new Map<string, Promise<DrawnDeck>>();
  readonly #pages = new Map<string, Promise<string>>();
  readonly #bodies = new Map<Slide, Promise<string>>();
  #index: DeckIndex | undefined;

  constructor(options: DeckOptions = {}) {
    super();
    if (!isPlainObject(options))
      throw new HinoteError("new Hinote() takes an options object.", {
        code: "deck-option",
        hint: 'Pass the options as an object, such as new Hinote({ section: "Results" }).',
      });
    this.config = parseDeckOptions(options);
    // A deck built while pages are open is an edited deck (`bun --hot`, `hinote dev`).
    syncHub().reloadAll();

    this.use(presenter());
    this.use(sync());
    this.use(
      hinote({
        document: options.document,
        theme: options.theme,
        transition: options.transition,
        css: options.css,
      }),
    );
    const trailingSlash = this.config.document?.trailingSlash === true;
    if (trailingSlash)
      this.use(
        appendTrailingSlash({
          skip: (path) => !this.#isSlashlessRoute(path),
        }),
      );

    // A deck with no slides still answers at its root, with an empty stage.
    for (const role of ["view", "presenter"] as const) {
      const route = rootRoute(role, trailingSlash);
      this.get(route, this.#page(role, 0, route));
    }

    this.get(`/${RUNTIME}`, (c) =>
      c.body(CLIENT_SCRIPT, 200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-cache",
      }),
    );
    this.get(`/${STYLESHEET}`, async (c) =>
      c.body((await this.draw("view", c.var.document)).css, 200, {
        "content-type": "text/css; charset=utf-8",
        "cache-control": "no-cache",
      }),
    );

    // A stream has no end, so it is not a file `hinote build` can write.
    this.get("/_hinote/events", disableSSG(), (c) => {
      if (!c.var.sync && !this.live) return c.notFound();
      const id = c.req.query("id") ?? crypto.randomUUID();
      const channel = c.req.query("channel") ?? "";
      return streamSSE(c, async (stream) => {
        const disconnect = syncHub().connect(channel, id, (message) => {
          void stream.writeSSE({ data: JSON.stringify(message) });
        });
        stream.onAbort(disconnect);
        try {
          // Comments keep idle connections open on servers with short idle timeouts.
          while (!stream.aborted) {
            await stream.write(": ping\n\n");
            await stream.sleep(PING_MS);
          }
        } finally {
          disconnect();
        }
      });
    });

    // A JSON body of at most MAX_MESSAGE_BYTES. Without the JSON content type
    // the body is not read, so the message is refused.
    this.post(
      "/_hinote/sync",
      (c, next) => (c.var.sync ? next() : c.notFound()),
      bodyLimit({
        maxSize: MAX_MESSAGE_BYTES,
        onError: (c) => c.body(null, 413),
      }),
      validator("json", (body: unknown, c) =>
        isSyncPost(body) ? body : c.body(null, 400),
      ),
      (c) => {
        const { channel, from, message } = c.req.valid("json");
        syncHub().broadcast(channel, message, from);
        return c.body(null, 204);
      },
    );
  }

  // The slides in the order they were registered, which is the order of the
  // talk and of the routes.
  get slides(): readonly Slide[] {
    return this.#slides;
  }

  /**
   * A slide after those registered, as a JSX element or a function that returns
   * one. Slides are in the order `.slide()` is called.
   */
  slide(body: SlideBody): this;
  /** A slide with options, such as its title, notes, and layout. */
  slide(options: SlideOptionsOf<E>, body: SlideBody): this;
  /**
   * The slides of a nested Hinote, in its order, with its section, theme,
   * transition, CSS, and layouts.
   */
  slide(child: AnyHinote): this;
  slide(...args: [unknown, unknown?]): this {
    this.#register(slidesOf(args));
    return this;
  }

  /**
   * A layout a slide picks by name, `{ layout: "title" }`: a component that
   * receives the slide's body as `children` and its SlideContext as `slide`. A
   * slide with no `layout` gets "default" when there is one, and `layout:
   * false` gets none. The slides of nested Hinotes find it too, unless their
   * own Hinote registers one by the same name.
   */
  layout<N extends string>(
    name: N,
    component: Layout,
  ): Hinote<E & { Layouts: Record<N, Layout> }> {
    if (typeof name !== "string" || name === "")
      throw new HinoteError(".layout() takes a name first.", {
        code: "layout",
        hint: 'Write app.layout("title", TitleLayout).',
      });
    if (typeof component !== "function")
      throw new HinoteError(`Layout "${name}" must be a component.`, {
        code: "layout",
        hint: `Pass a function that takes { children, slide }: app.layout("${name}", ({ children }) => <main>{children}</main>).`,
      });
    if (this.#layouts.has(name))
      throw new HinoteError(`Layout "${name}" is registered twice.`, {
        code: "layout",
        hint: "Register each name once on a Hinote. A nested Hinote may register its own by the same name.",
      });
    this.#layouts.set(name, component);
    this.#forget();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return this as unknown as Hinote<E & { Layouts: Record<N, Layout> }>;
  }

  #register(slides: readonly Slide[]): void {
    const section = this.config.section;
    for (const added of slides) {
      const layouts: readonly LayoutScope[] = [
        ...(added.layouts ?? []),
        this.#layouts,
      ];
      const slide =
        section === undefined
          ? { ...added, layouts }
          : {
              ...added,
              layouts,
              sections: [section, ...(added.sections ?? [])],
            };
      const index = this.#slides.length;
      const trailingSlash = this.config.document?.trailingSlash === true;
      try {
        for (const role of ["view", "presenter"] as const) {
          const route = slideRoute(role, index, trailingSlash);
          this.get(route, this.#page(role, index, route));
        }
      } catch {
        // Hono's router takes no route once it has matched a request.
        throw new HinoteError(
          `Slide ${index + 1} was added after the deck answered a request.`,
          {
            code: "slide-late",
            hint: "Register every slide with .slide() before the deck is served or mounted.",
          },
        );
      }
      this.#slides.push(slide);
    }
    this.#forget();
  }

  #isSlashlessRoute(path: string): boolean {
    const match = /\/(?:presenter(?:\/(\d+))?|(\d+))$/.exec(path);
    if (!match) return false;
    const raw = match[1] ?? match[2];
    if (raw === undefined) return true;
    const number = Number(raw);
    return (
      String(number) === raw && number >= 1 && number <= this.#slides.length
    );
  }

  #forget(): void {
    this.#index = undefined;
    this.#bodies.clear();
    this.#drawn.clear();
    this.#pages.clear();
  }

  // The handler of a slide's route.
  #page(role: Role, index: number, route: string) {
    return async (c: Context) => {
      if (role === "presenter" && !c.var.presenter) return c.notFound();
      const syncMode: Sync | undefined = c.var.sync
        ? // Written out for a static host, pages have no server to sync
          // through, so windows of one browser talk directly.
          isSSGContext(c)
          ? "broadcast"
          : "server"
        : this.live
          ? "reload"
          : undefined;
      const base = baseHref(c.req.path, route);
      return c.html(
        await this.#html(role, index, base, syncMode, c.var.document),
        200,
        {
          "cache-control": "no-store",
        },
      );
    };
  }

  get canvas(): Canvas {
    return parseAspect(this.config.document?.aspect ?? "16:9");
  }

  // The single file `hinote build --single` writes: every slide in one page
  // that opens without a server, with the slide in the hash.
  async render(): Promise<string> {
    return singlePage(await this.draw("static"), {
      importMap: this.importMap,
    });
  }

  // The page of one slide, as its route answers it. `base` is the deck root
  // as `<base href>` names it; it defaults to the root seen from the route.
  async renderSlide(
    index: number,
    role: Role = "view",
    options: { base?: string; sync?: Sync; document?: DocumentOptions } = {},
  ): Promise<string> {
    const drawn = await this.draw(role, options.document);
    const route = slideRoute(
      role,
      index,
      this.config.document?.trailingSlash === true,
    );
    return slidePage(drawn, index, {
      base: options.base ?? baseHref(route, route),
      sync: options.sync,
      stylesheet: stylesheetHref(drawn),
      script: RUNTIME_HREF,
      importMap: this.importMap,
    });
  }

  // Every slide drawn for one kind of page, once: citations are numbered and
  // links resolved across the whole deck, so a slide's page needs them all.
  // A document given here, such as one set in front of the deck for this
  // request, wins over the deck's own.
  draw(
    drawing: Drawing,
    document: DocumentOptions | undefined = this.config.document,
  ): Promise<DrawnDeck> {
    return cached(
      this.#drawn,
      `${drawing} ${JSON.stringify(document ?? null)}`,
      () => drawDeck(this.#input(this.slides, document), drawing),
    );
  }

  #html(
    role: Role,
    index: number,
    base: string,
    syncMode: Sync | undefined,
    document: DocumentOptions | undefined,
  ) {
    const key = `${role} ${index} ${base} ${syncMode} ${JSON.stringify(document ?? null)}`;
    return cached(this.#pages, key, () =>
      this.renderSlide(index, role, { base, sync: syncMode, document }).then(
        (rendered) => {
          // A file no build named in the import map: the browser cannot load
          // it, so the script would never run.
          const unbundled = fileImports(rendered).filter(
            (href) => this.importMap?.[href] === undefined,
          );
          if (unbundled.length > 0)
            throw new HinoteError(
              `A slide imports ${unbundled.join(", ")}, which the import map does not name.`,
              {
                code: "script-unbundled",
                hint: 'Bundle the file for the browser and name its bundle under that URL: deck.importMap = { [new URL("./poll.client.ts", import.meta.url).href]: "/assets/poll.js" }. The hinote CLI does this itself.',
              },
            );
          return rendered;
        },
      ),
    );
  }

  // Renders each slide as a page of its own, so a slide that fails can be
  // named (`hinote check`, `hinote inspect`). A failure is kept, not thrown.
  // The pages are for reading, so they carry no runtime.
  async renderEach(
    drawing: Drawing = "static",
  ): Promise<({ html: string } | { error: unknown })[]> {
    const results: ({ html: string } | { error: unknown })[] = [];
    for (const slide of this.slides) {
      try {
        results.push({
          html: await singlePage(
            await drawDeck(this.#input([slide], this.config.document), drawing),
            {
              runtime: false,
            },
          ),
        });
      } catch (error) {
        results.push({ error });
      }
    }
    // Citations are numbered for the whole deck, as a link resolves to it.
    const order = citationOrder(
      results.flatMap((result) => ("html" in result ? [result.html] : [])),
    );
    return results.map((result) =>
      "html" in result ? { html: numberCitations(result.html, order) } : result,
    );
  }

  // Where each slide id is in the whole deck. Two slides with one id would
  // make a link ambiguous, so that is an error instead of the first match.
  #targets(): Map<string, number> {
    const targets = new Map<string, number>();
    for (const [index, slide] of this.slides.entries()) {
      const id = slide.options.id;
      if (id === undefined) continue;
      const first = targets.get(id);
      if (first !== undefined)
        throw new HinoteError(
          `Slides ${first + 1} and ${index + 1} both have the id "${id}".`,
          { hint: "Give each slide its own id." },
        );
      targets.set(id, index);
    }
    return targets;
  }

  // What a drawing of any of the slides reads from the whole deck, worked out
  // once until another slide is registered: `renderEach` draws every slide
  // alone, and each would otherwise walk the deck again.
  #whole(): DeckIndex {
    if (this.#index) return this.#index;
    // A slide registered twice is where it first is, as a link to its id would go.
    const indices = new Map<Slide, number>();
    for (const [index, slide] of this.slides.entries())
      if (!indices.has(slide)) indices.set(slide, index);
    return (this.#index = {
      indices,
      sections: outline(this.slides),
      targets: this.#targets(),
    });
  }

  #input(
    slides: readonly Slide[],
    document: DocumentOptions | undefined,
  ): DeckInput {
    const { indices, sections, targets } = this.#whole();
    const indexOf = (slide: Slide) => indices.get(slide) ?? -1;
    // Numbers come from the whole deck, so rendering one slide still says "2 / 12".
    const pageNumbers =
      document?.pageNumber === true
        ? slides.map((slide) => indexOf(slide) + 1)
        : undefined;
    const place = (slide: Slide) => {
      const index = indexOf(slide);
      // Built when a slide reads it: every slide's own contents would be
      // the number of slides times the number of sections.
      let contents: ContentsEntry[] | undefined;
      return {
        get contents() {
          return (contents ??= contentsAt(sections, index));
        },
        number: index + 1,
        total: this.slides.length,
      };
    };
    return {
      slides,
      targets,
      place,
      // Drawn once for every kind of page, so a component that is slow to
      // render, such as a diagram, runs once per slide.
      body: (slide) =>
        cached(this.#bodies, slide, () => slideBody(slide, place(slide))),
      theme: this.config.theme,
      title: document?.title,
      lang: document?.lang,
      canvas: parseAspect(document?.aspect ?? "16:9"),
      transition: this.config.transition,
      css: this.config.css,
      pageNumbers,
      pageCount: pageNumbers && this.slides.length,
      trailingSlash: this.config.document?.trailingSlash === true,
    };
  }
}
