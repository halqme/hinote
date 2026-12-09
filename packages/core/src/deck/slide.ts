// A slide and its options. A Hinote registers slides in deck.ts; this module
// stays free of deck.ts, since a deck renders slides.
import type { SlideContext, Theme } from "@hinotejs/types";
import type { Child } from "hono/jsx";

import { SLIDE_ID } from "../components/link.tsx";
import { HinoteError } from "../errors.ts";
import { didYouMean } from "../suggest.ts";
import {
  type CssInput,
  type CssSource,
  parseCss,
  type StyleLayer,
} from "./css.ts";
import { cssValue, parseTheme } from "./theme.ts";
import { parseTransition, type Transition } from "./transition.ts";

// A render function may be async, and so may the components it uses.
export type SlideRender = (slide: SlideContext) => Child | Promise<Child>;

// What a layout receives: the slide's body and its SlideContext, so one
// layout can put the title, a header, or a footer around every slide that
// names it.
export type LayoutProps = { children: Child; slide: SlideContext };

// A layout a Hinote registers with `.layout(name, component)`.
export type Layout = (props: LayoutProps) => Child | Promise<Child>;

// The layouts one Hinote registered, by name.
export type LayoutScope = ReadonlyMap<string, Layout>;

export type SlideOptions = {
  // A name that <Link to> points at. Unique in the deck.
  id?: string;
  notes?: string;
  title?: string;
  background?: string;
  class?: string;
  theme?: Theme;
  // How this slide enters. Defaults to the deck's transition.
  transition?: Transition;
  // CSS for this slide only. It wins over the CSS of the decks around it.
  css?: CssInput;
  // `false` hides the deck's page number on this slide. `true` does nothing
  // unless the deck turned page numbers on.
  pageNumber?: boolean;
  // The name of a layout a Hinote around the slide registered. Without it the
  // slide gets the "default" layout when there is one; `false` gets none.
  layout?: string | false;
};

export type Slide = {
  readonly kind: "slide";
  readonly options: Omit<SlideOptions, "css"> & {
    css?: readonly CssSource[];
  };
  readonly render: SlideRender;
  // CSS of the nested decks around this slide, outermost first.
  readonly styles?: readonly StyleLayer[];
  // Sections of the decks around this slide, outermost first.
  readonly sections?: readonly string[];
  // The layouts of the decks around this slide, innermost first, so the
  // nearest one with a name wins.
  readonly layouts?: readonly LayoutScope[];
};

const OPTION_KEYS = new Set([
  "id",
  "notes",
  "title",
  "background",
  "class",
  "theme",
  "transition",
  "css",
  "pageNumber",
  "layout",
]);

// Options a Hinote takes for all its slides and a slide does not.
const DECK_KEYS = new Set(["section", "document"]);

export function parseSlideOptions(
  value: Record<string, unknown>,
): Slide["options"] {
  for (const key of Object.keys(value)) {
    if (!OPTION_KEYS.has(key))
      throw new HinoteError(`Unknown slide option "${key}".`, {
        hint: DECK_KEYS.has(key)
          ? `"${key}" belongs to the Hinote around the slide: new Hinote({ ${key} }).`
          : didYouMean(key, [...OPTION_KEYS]),
      });
  }
  const options: Slide["options"] = {};
  if (value.id !== undefined) {
    if (typeof value.id !== "string" || !SLIDE_ID.test(value.id))
      throw new HinoteError(
        'Slide option "id" must be letters, digits, "_", or "-", such as "method".',
      );
    options.id = value.id;
  }
  for (const key of ["notes", "title", "background"] as const) {
    const entry = value[key];
    if (entry === undefined) continue;
    if (typeof entry !== "string")
      throw new HinoteError(`Slide option "${key}" must be a string.`);
    options[key] = key === "background" ? cssValue(entry, "background") : entry;
  }
  if (value.class !== undefined) {
    if (typeof value.class !== "string")
      throw new HinoteError('Slide option "class" must be a string.');
    options.class = value.class;
  }
  if (value.theme !== undefined)
    options.theme = parseTheme(value.theme, "slide theme");
  if (value.transition !== undefined)
    options.transition = parseTransition(
      value.transition,
      'Slide option "transition"',
    );
  if (value.css !== undefined)
    options.css = parseCss(value.css, 'Slide option "css"');
  if (value.pageNumber !== undefined) {
    if (typeof value.pageNumber !== "boolean")
      throw new HinoteError('Slide option "pageNumber" must be true or false.');
    options.pageNumber = value.pageNumber;
  }
  if (value.layout !== undefined) {
    if (
      value.layout !== false &&
      (typeof value.layout !== "string" || value.layout === "")
    )
      throw new HinoteError(
        'Slide option "layout" must be the name of a layout, or false for none.',
      );
    options.layout = value.layout;
  }
  return options;
}
