import { Contents, Hinote } from "hinote";

import { type Layouts, Spread } from "../parts.tsx";

// The index is the page after the cover, not a part you enter, so it has no door.
// <Contents> reads the sections from the deck: each door's id and title.
// Its running head carries the wordmark, in the "brand" layout deck.tsx
// registers; the type parameter says this deck's slides may name it.
const contents = new Hinote<{ Layouts: Layouts }>({ section: "Contents" });

contents.slide(
  {
    title: "Each section starts at a door you can open from here",
    transition: "none",
    layout: "brand",
    notes:
      "The wordmark moved here from the cover: that is <Morph>. <Contents> lists the sections deck.tsx holds; each link jumps to a door by its id.",
  },
  (slide) => (
    <Spread
      headline={
        <h2>
          Each section starts at a <em>door</em> you can open from here
        </h2>
      }
    >
      <Contents slide={slide} skipCurrent class="toc" />
    </Spread>
  ),
);

export default contents;
