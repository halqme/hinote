// Where the talk is, drawn from the deck's sections: the sections in a row,
// a dot for each slide of the current section, and a bar through the deck.
import type { ContentsEntry, SlideContext } from "@hinotejs/types";

import { HinoteError } from "../errors.ts";
import { Link } from "./link.tsx";
import { MORPH_NAME } from "./morph.tsx";

export type IndicatorProps = {
  // The context the slide's render function received.
  slide: SlideContext;
  class?: string;
  // Stay in place while a slide transition moves the slide. Defaults to each
  // component's own name; pass a custom name when the same component appears
  // more than once on a slide, or `false` to move with the slide.
  morph?: boolean | string;
};

function classNames(base: string, extra: string | undefined) {
  return extra ? `${base} ${extra}` : base;
}

function chromeName(
  morph: boolean | string | undefined,
  fallback: string,
  component: string,
): string | undefined {
  if (morph === false) return undefined;
  if (morph === undefined || morph === true) return fallback;
  if (typeof morph !== "string" || !MORPH_NAME.test(morph))
    throw new HinoteError(
      `<${component} morph> must be true, false, or letters, digits, "_", or "-", such as "${fallback}".`,
    );
  return morph;
}

// The innermost section the slide is in, or undefined outside every section.
function ownSection(
  entries: readonly ContentsEntry[],
): ContentsEntry | undefined {
  const entry = entries.find((candidate) => candidate.current);
  return entry && (ownSection(entry.sections) ?? entry);
}

// The outermost sections in a row, each a link to its first slide when that
// slide has an id. The one the slide is in is `is-current`.
export function SectionBar(props: IndicatorProps) {
  const chrome = chromeName(props.morph, "section-bar", "SectionBar");
  return (
    <nav
      class={classNames("hinote-section-bar", props.class)}
      data-hinote-chrome={chrome}
    >
      <ol>
        {props.slide.contents.map((entry) => (
          <li
            class={
              entry.current
                ? "hinote-section-bar-item is-current"
                : "hinote-section-bar-item"
            }
            aria-current={entry.current ? "true" : undefined}
          >
            {entry.id === undefined ? (
              <span class="hinote-section-bar-name">{entry.name}</span>
            ) : (
              <Link to={entry.id} class="hinote-section-bar-name">
                {entry.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

// One dot for each slide of the innermost section the slide is in, this
// slide's dot `is-current`. Nothing outside every section.
export function SectionDots(props: IndicatorProps) {
  const chrome = chromeName(props.morph, "section-dots", "SectionDots");
  const section = ownSection(props.slide.contents);
  if (section === undefined) return null;
  const at = props.slide.number - section.first;
  return (
    <ol
      class={classNames("hinote-section-dots", props.class)}
      data-hinote-chrome={chrome}
      aria-label={`${section.name}: slide ${at + 1} of ${section.count}`}
    >
      {Array.from({ length: section.count }, (_, index) => (
        <li class={index === at ? "is-current" : undefined} />
      ))}
    </ol>
  );
}

// A bar filled as far as this slide is through the deck, with a tick where
// each outermost section after the first slide starts.
export function Progress(props: IndicatorProps) {
  const chrome = chromeName(props.morph, "progress", "Progress");
  const { number, total } = props.slide;
  return (
    <div
      class={classNames("hinote-progress", props.class)}
      data-hinote-chrome={chrome}
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={number}
      style={{ "--hinote-progress": String(number / total) }}
    >
      <span class="hinote-progress-bar" />
      {props.slide.contents
        .filter((entry) => entry.first > 1)
        .map((entry) => (
          <span
            class="hinote-progress-tick"
            style={{ "--hinote-at": String((entry.first - 1) / total) }}
          />
        ))}
    </div>
  );
}
