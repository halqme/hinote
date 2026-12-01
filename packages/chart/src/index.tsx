import { escapeAttribute, fnv1a, PackageError } from "@hinote/shared";
import { createChartRuntime, renderChartSvg } from "@tanstack/charts";
import { raw } from "hono/html";

import describedModule from "./described.chart.ts";
import { measureText } from "./measure.ts";
import { type ChartModule, type Entry, isChartModule } from "./module.ts";
import { type DescribedChart, describedSteps, isSpec } from "./spec.ts";

export { areas, bars, dots, lines } from "./spec.ts";
export { chartModule } from "./module.ts";
export type { ChartModule } from "./module.ts";
// Everything to write a chart module, from the one copy of TanStack Charts
// this package draws with: defineChart, the marks, and the scales.
export * from "@tanstack/charts";
export { scaleBand } from "@tanstack/charts/scales/band";
export { scaleLinear } from "@tanstack/charts/scales/linear";
export { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
export { scalePoint } from "@tanstack/charts/scales/point";
export { scaleUtc } from "@tanstack/charts/scales/time";
export type { BarOptions, DescribedChart, SeriesOptions } from "./spec.ts";

type Common = {
  // What the chart shows, for screen readers.
  label: string;
  description?: string;
  // Canvas pixels.
  width?: number;
  height?: number;
  // How much larger than TanStack's own the chart is drawn: its 11px labels
  // become 11 * scale. The default 2.5 makes them about as large as small
  // slide text.
  scale?: number;
  // false leaves the SVG as the server drew it and adds no script.
  animate?: boolean;
  // In a server of your own, the URL of the chart module as you bundled it
  // for the browser. The hinote CLI bundles it without this.
  src?: string;
  class?: string;
};

export type ChartProps<D = unknown> = Common &
  (
    | {
        // A chart module, with its data.
        chart: ChartModule<D>;
        data: D;
        steps?: never;
      }
    | {
        // A chart module with one set of data for each step, the first
        // shown before any. Each after the first is a step of the slide,
        // numbered with its <Step>s.
        chart: ChartModule<D>;
        steps: readonly D[];
        data?: never;
      }
    | {
        // One chart from bars(), lines(), areas(), or dots().
        chart: DescribedChart;
        data?: never;
        steps?: never;
      }
    | {
        // One for each step. They share their axes, so the marks move
        // against axes that hold still.
        steps: readonly DescribedChart[];
        chart?: never;
        data?: never;
      }
  );

const WIDTH = 1600;
const HEIGHT = 720;
const SCALE = 2.5;

function positive(name: string, value: number): number {
  if (!(value > 0) || !Number.isFinite(value))
    throw new PackageError(
      `<Chart ${name}> must be a positive number.`,
      "chart",
    );
  return value;
}

// Stable across renders, distinct for distinct charts: the SVG ids of every
// slide share one page.
const idOf = (text: string) => `hc${fnv1a(text).toString(16).padStart(8, "0")}`;

// Safe inside a <script>: no "<" survives to end it.
const safeJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, "\\u003c");

// The module that defines the chart, and the data of each step.
function planOf<D>(props: ChartProps<D>): {
  module: ChartModule<any>;
  steps: readonly unknown[];
} {
  if (isChartModule(props.chart)) {
    const steps = props.steps ?? (props.data === undefined ? [] : [props.data]);
    if (steps.length === 0)
      throw new PackageError(
        "<Chart chart={module}> needs data={...} or steps={[...]}.",
        "chart",
      );
    return { module: props.chart, steps };
  }
  const items = props.steps ?? (props.chart ? [props.chart] : []);
  if (items.length === 0 || !items.every(isSpec))
    throw new PackageError(
      "<Chart> needs chart={bars(rows, { x, y })}, steps={[...]}, or a chart module with data.",
      "chart",
      "Write any other chart in a module the page can load too: export default chartModule(import.meta.url, (rows) => defineChart({ ... })), then <Chart chart={sales} data={rows} />.",
    );
  return { module: describedModule, steps: describedSteps(items) };
}

function svgOf(
  module: ChartModule<any>,
  data: unknown,
  size: { width: number; height: number },
  options: { ariaLabel: string; ariaDescription?: string; idPrefix: string },
): string {
  const runtime = createChartRuntime();
  try {
    return renderChartSvg(
      runtime.render(module.define(data), size, { measureText }),
      options,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PackageError(
      `<Chart> could not draw its chart: ${message}`,
      "chart",
    );
  } finally {
    runtime.destroy();
  }
}

// Drawn while the slide renders: the page has the finished chart before any
// script runs, and a printout, a snapshot, or the presenter's preview shows
// it whole. The server draws the last step, which is what the slide shows
// with every step out. In the page, the chart module draws it again from the
// same data. The first series takes the theme's accent; the rest keep
// TanStack's palette.
export function Chart<D>(props: ChartProps<D>) {
  if (typeof props.label !== "string" || props.label === "")
    throw new PackageError(
      "<Chart> needs a label that says what it shows.",
      "chart",
    );
  const width = positive("width", props.width ?? WIDTH);
  const height = positive("height", props.height ?? HEIGHT);
  const scale = positive("scale", props.scale ?? SCALE);
  const { module, steps } = planOf(props);
  // Drawn small and enlarged by the viewBox, so text and lines grow with it.
  const size = { width: width / scale, height: height / scale };
  const entry: Entry = { steps: [...steps], size };
  // The module as the page imports it: the URL of its bundle, or its file,
  // which whoever bundles the deck's <Script> files maps to theirs.
  const specifier = props.src ?? module.url;
  const json = safeJson(entry);
  const id = idOf(specifier + json + props.label);
  const svg = svgOf(module, steps.at(-1), size, {
    ariaLabel: props.label,
    ariaDescription: props.description,
    idPrefix: id,
  });
  const className = props.class ? ` ${escapeAttribute(props.class)}` : "";
  // The same reservation as <Play>. Each step after the first takes the
  // next step of the slide, and hinote.observe counts those for this element.
  const reserved =
    steps.length > 1 ? ` data-hinote-play="auto:${steps.length - 1}"` : "";
  const figure = `<div class="hinote-chart${className}" data-hinote-chart="${id}"${reserved} style="width:${width}px;height:${height}px;--ts-chart-1:var(--hinote-color-accent)">${svg}</div>`;
  if (props.animate === false) return raw(figure);
  // The module as <Script> writes it, for whoever bundles the deck's scripts
  // to bundle, or the URL of the bundle given as src. Then the chart's own
  // script, which imports the module and hands it the data; the page keeps it
  // under its name (the markup from @hinote/types).
  const script = props.src
    ? `<script type="module" src="${escapeAttribute(props.src)}"></script>`
    : `<script type="module" data-hinote-src="${escapeAttribute(module.url)}"></script>`;
  const draw = `import chart from ${safeJson(specifier)};chart.draw(${JSON.stringify(id)}, ${json});`;
  return raw(
    `${figure}${script}<script type="module" data-hinote-script="@hinote/chart:${id}">${draw}</script>`,
  );
}
