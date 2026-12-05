---
name: hinote-chart
description: Draw charts that animate step by step on hinote slides with <Chart> from @hinotejs/chart. Use when a slide shows numbers as bars, lines, areas, or dots.
---

# @hinotejs/chart

`<Chart>` for [hinote](https://github.com/halqme/hinote/tree/main/packages/hinote): a [TanStack Charts](https://github.com/TanStack/charts) chart drawn while the slide renders, then animated in the page. Bars grow in when the slide opens, and a chart with steps moves to its next data at each step.

This guide ships with hinote and matches its version; the package is released with the same version.

```sh
bun add @hinotejs/chart
```

```tsx
import { bars, Chart } from "@hinotejs/chart";
import { Hinote, Step } from "hinote";

const q1 = [
  { month: "Jan", sales: 120 },
  { month: "Feb", sales: 180 },
  { month: "Mar", sales: 150 },
];
const q2 = [
  { month: "Jan", sales: 210 },
  { month: "Feb", sales: 260 },
  { month: "Mar", sales: 300 },
];

export const sales = new Hinote().slide(
  <section>
    <h2>Sales</h2>
    <Chart label="Monthly sales" chart={bars(q1, { x: "month", y: "sales" })} />
  </section>,
);

// One chart for each step, the first shown before any.
export const growth = new Hinote().slide(
  <section>
    <h2>Growth</h2>
    <Chart
      label="Sales by quarter"
      steps={[q1, q2].map((rows) => bars(rows, { x: "month", y: "sales" }))}
    />
    <Step>Twice the first quarter</Step>
  </section>,
);
```

The data, the chart, and its steps are all in the slide. The server draws the chart, and the page draws it again from the same data to animate it.

## Charts

`bars`, `lines`, `areas`, and `dots` take the rows and the fields to show:

| Option             | What it does                                                                      |
| ------------------ | --------------------------------------------------------------------------------- |
| `x`, `y`           | The field along the bottom (a category or a number), and the field for the height |
| `color`            | A field that splits the rows into series, each in its own color                   |
| `stack`            | `bars` only: stack the series instead of setting them side by side                |
| `domain`           | The vertical axis, such as `[0, 500]`                                             |
| `xLabel`, `yLabel` | Axis titles                                                                       |

- The field names are checked against the rows' type.
- Without `domain`, the axes span the data of every step, so the marks move against axes that hold still. A mark keeps its place by its `x` (and `color`), so a bar grows or shrinks instead of leaving and entering.
- `areas` stacks its series.

## Chart modules

Any other chart is TanStack's `defineChart`, in a chart module: a file that the server and the page both import. It exports `chartModule(import.meta.url, define)`, where `define` makes the chart from its data:

```ts
// sales.chart.ts
import {
  barY,
  chartModule,
  defineChart,
  ruleY,
  scaleBand,
  scaleLinear,
} from "@hinotejs/chart";

export type Sale = { month: string; sales: number };

export default chartModule(import.meta.url, (rows: readonly Sale[]) =>
  defineChart({
    marks: [barY(rows, { x: "month", y: "sales", key: "month" }), ruleY([200])],
    scales: {
      x: { scale: scaleBand },
      y: { scale: scaleLinear().domain([0, 300]), grid: true },
    },
  }),
);
```

```tsx
import sales from "./sales.chart.ts";

<Chart label="Sales against the target" chart={sales} steps={[q1, q2]} />;
```

- `chart` takes the module, and `data` its data, or `steps` one set of data for each step.
- Import `defineChart`, the marks, and the scales from `@hinotejs/chart`: everything `@tanstack/charts` exports, plus `scaleBand`, `scaleLinear`, `scaleOrdinal`, `scalePoint`, and `scaleUtc`. The deck does not install `@tanstack/charts` itself, so the server and the page use the same version.
- The page imports the module too, as it does a client module, so it runs in the browser: keep server-only code, such as reading files, in the slide, and pass the result as data.
- The data reaches the page as JSON, so it holds strings, numbers, booleans, arrays, and plain objects. Turn dates into numbers or strings, and back inside `define` if a scale needs them.
- For steps, give marks a `key` that stays the same, and fix the axes with a configured scale (`scaleLinear().domain([0, 300])`): a scale given as a factory fits each step's own data.
- A definition passed as `chart` directly is refused, with the module form as the hint: the page could not draw it again.

## Props

- `label` says what the chart shows, for screen readers; `description` can say more.
- `width` and `height` are canvas pixels, 1600 by 720 unless given.
- `scale` enlarges the chart over TanStack's own size, 2.5 unless given, so its 11px labels read as small slide text. Lines and dots grow with it.
- `animate={false}` keeps the SVG the server drew and adds no script.
- The first series takes the theme's accent color.

## How it runs

- The server draws the last step as SVG: what the slide shows with every step out, in a printout, a snapshot, the presenter's previews, or a page without scripts. Each step after the first is a step of the slide, numbered with its `<Step>`s in document order.
- Each chart's small inline script imports its module, `bars` and the like included, which `@hinotejs/chart` ships as a chart module of its own, and hands it each step's data. When the chart's slide is shown, TanStack's host (`mountChartRenderer` with `@tanstack/charts/motion`) draws it again in place of the SVG, grows it in, and moves it to each step's data; off its slide it is the server's SVG again. Motion honors `prefers-reduced-motion`.
- Labels are measured the same way on the server and in the page, so the chart the page draws lies exactly where the server's was.
- The hinote CLI bundles the chart modules with the deck's client modules, with only the parts of TanStack Charts they import, and what they share once: about 50 KB gzipped for a bar chart.
- In a server of your own, which the CLI does not bundle for, bundle each chart module for the browser yourself, `@hinotejs/chart/described` for `bars` and the like, with code splitting so the modules share TanStack Charts, and name each bundle in the deck's import map under the module's URL: `deck.importMap = { [sales.url]: "/assets/sales.js", [described.url]: "/assets/described.js" }`, with `described` imported from `@hinotejs/chart/described`. Without it, the deck refuses the page with `script-unbundled`.
