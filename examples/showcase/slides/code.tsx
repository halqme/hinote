import { Code } from "@hinotejs/code";
import { Hinote } from "hinote";

import { door, Page, type Section } from "../parts.tsx";

export const entry = {
  to: "code",
  name: "Code",
  line: "The page is finished HTML",
} satisfies Section;

const code = new Hinote({ section: entry.name });
code.slide(door(entry));

code.slide(
  {
    title: "A slide is a function that returns JSX",
    transition: "none",
    notes:
      "The sample is the whole shape: a deck, a slide registered on it, and the deck exported.",
  },
  (slide) => (
    <Page
      slide={slide}
      headline={
        <h2>
          A slide is a <em>function</em> that returns JSX
        </h2>
      }
      standfirst={
        <p class="standfirst">
          It renders on the server, so the page gets finished HTML and CSS.
        </p>
      }
    >
      <Code lang="tsx">{`
        import { Hinote, Step } from "hinote";

        const app = new Hinote({ transition: "fade" });

        app.slide({ title: "Plan" }, (slide) => (
          <ul>
            <Step as="li" effect="up">{slide.title}: measure</Step>
            <Step as="li" effect="up">Change one thing</Step>
          </ul>
        ));

        export default app;
      `}</Code>
    </Page>
  ),
);

export default code;
