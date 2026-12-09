import { Math } from "@hinotejs/katex";
import { Hinote } from "hinote";

import { door, type Section, Spread } from "../parts.tsx";

export const entry = {
  to: "math",
  name: "Math",
  line: "Set while the slide renders",
} satisfies Section;

const math = new Hinote({ section: entry.name });
math.slide(door(entry));

math.slide(
  { title: "Formulas are MathML, with no script or font", transition: "slide" },
  <Spread
    headline={
      <h2>
        Formulas are <em>MathML</em>, with no script or font
      </h2>
    }
    standfirst={
      <p class="standfirst">
        KaTeX turns <Math inline tex="\LaTeX" /> into MathML while the slide
        renders.
      </p>
    }
  >
    <div class="formula">
      <Math tex="\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}" />
    </div>
  </Spread>,
);

export default math;
