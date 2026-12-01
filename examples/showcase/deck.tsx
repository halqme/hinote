import { Hinote } from "hinote";

import { theme } from "./parts.tsx";
import charts from "./slides/charts.tsx";
import code from "./slides/code.tsx";
import contents from "./slides/contents.tsx";
import cover from "./slides/cover.tsx";
import diagrams from "./slides/diagrams.tsx";
import end from "./slides/end.tsx";
import icons from "./slides/icons.tsx";
import layout from "./slides/layout.tsx";
import math from "./slides/math.tsx";
import morph from "./slides/morph.tsx";
import qr from "./slides/qr.tsx";
import sequences from "./slides/sequences.tsx";
import steps from "./slides/steps.tsx";

import style from "./style.css" with { type: "text" };

// Settings and order. The contents page lists the sections in this order.
const app = new Hinote({
  document: { title: "hinote showcase", lang: "en", pageNumber: true },
  theme,
  css: style,
});
app.slide(cover);
app.slide(contents);
app.slide(layout);
app.slide(code);
app.slide(charts);
app.slide(diagrams);
app.slide(sequences);
app.slide(math);
app.slide(icons);
app.slide(qr);
app.slide(morph);
app.slide(steps);
app.slide(end);

export default app;
