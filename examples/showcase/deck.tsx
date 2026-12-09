import { Hinote } from "hinote";

import { layouts, theme } from "./parts.tsx";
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

// Settings, layouts, and order. The contents page lists the sections in
// this order. Every slide gets the "default" layout, the running head, unless
// it names another or opts out with layout: false, as the doors and covers do.
const app = new Hinote({
  document: { title: "hinote showcase", lang: "en", pageNumber: true },
  theme,
  css: style,
})
  .layout("default", layouts.default)
  .layout("brand", layouts.brand);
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
