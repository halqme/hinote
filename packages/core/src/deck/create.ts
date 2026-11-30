// createSlide builds both slides and decks, so it depends on deck.ts, which
// depends on slide.ts; neither of those depends back on this module.
import { Hinote, type DeckOptions } from "./deck.ts";
import type { StyleLayer } from "./css.ts";
import { HinoteError } from "../errors.ts";
import { isPlainObject } from "../guards.ts";
import {
  isRender,
  isSlide,
  parseSlideOptions,
  type Slide,
  type SlideOptions,
  type SlideRender,
} from "./slide.ts";
import { mergeTheme } from "./theme.ts";

export type SlideInput = Slide | Hinote;

// Duck-typed because `hinote dev` loads the deck with its own bundled copy of hinote.
export function isDeck(value: unknown): value is Hinote {
  return (
    isPlainObject(value) &&
    value.kind === "deck" &&
    Array.isArray(value.slides) &&
    typeof value.fetch === "function"
  );
}

// A nested deck lends its theme, transition, and CSS to its slides; a slide's own still wins.
function nestedSlides(deck: Hinote): Slide[] {
  if (deck.config.document)
    throw new HinoteError(
      'A nested deck sets "document", which only the top-level deck can set.',
      {
        code: "deck-option",
        hint: 'Move it to the outermost createSlide, the one deck.tsx exports. A nested deck takes "section", "theme", "transition", and "css".',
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

function inSection(slides: Slide[], section: string | undefined): Slide[] {
  if (section === undefined) return slides;
  return slides.map((slide) => ({
    ...slide,
    sections: [section, ...(slide.sections ?? [])],
  }));
}

function flatten(nodes: readonly unknown[]): Slide[] {
  const slides: Slide[] = [];
  for (const node of nodes) {
    if (isSlide(node)) slides.push(node);
    else if (isDeck(node)) slides.push(...nestedSlides(node));
    else
      throw new HinoteError(
        "createSlide() arrays can only contain slides or decks.",
      );
  }
  return slides;
}

export function createSlide(render: SlideRender): Slide;
export function createSlide(options: SlideOptions, render: SlideRender): Slide;
/** A deck. Nested decks in `nodes` are flattened in order. Pass a deck as it is; do not map or flatMap it into slides yourself. */
export function createSlide(nodes: readonly SlideInput[]): Hinote;
/** A deck with options. Nested decks in `nodes` are flattened in order. Pass a deck as it is; do not map or flatMap it into slides yourself. */
export function createSlide(
  options: DeckOptions,
  nodes: readonly SlideInput[],
): Hinote;
export function createSlide(first?: unknown, second?: unknown): Slide | Hinote {
  if (isRender(first) && second === undefined) {
    return { kind: "slide", options: {}, render: first };
  }
  if (Array.isArray(first) && second === undefined) {
    const deck = new Hinote();
    deck.register(flatten(first));
    return deck;
  }
  if (
    isPlainObject(first) &&
    !isSlide(first) &&
    !isDeck(first) &&
    Array.isArray(second)
  ) {
    const deck = new Hinote(first);
    deck.register(inSection(flatten(second), deck.config.section));
    return deck;
  }
  if (
    isPlainObject(first) &&
    !isSlide(first) &&
    !isDeck(first) &&
    isRender(second)
  ) {
    return {
      kind: "slide",
      options: parseSlideOptions(first),
      render: second,
    };
  }
  throw new HinoteError(
    "createSlide() expects a render function or an array of slides, optionally after an options object.",
    {
      code: "slide-shape",
      hint: "Wrap JSX in a function: createSlide(() => <Title />), not createSlide(<Title />).",
    },
  );
}
