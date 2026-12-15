// A chart module: a file that both the server and the page import, which
// defines a chart from its data. The server draws it as SVG; in the page,
// where <Chart> has the same file bundled as a <Script>, TanStack's host
// draws it again from the same data, grows it in, and moves it at each step.
import type { HinoteClient } from "@hinotejs/core/types";
import type { DomChartDefinition } from "@tanstack/charts";
import { motion } from "@tanstack/charts/motion";
import { mountChartRenderer } from "@tanstack/charts/renderer";

import { measureText } from "./measure.ts";

const MODULE = Symbol.for("hinote-chart-module");

export type ChartModule<D> = {
  readonly [MODULE]: true;
  // The module's own URL, as import.meta.url gives it on the server.
  readonly url: string;
  readonly define: (data: D) => DomChartDefinition<any>;
  // In the page: draws the chart <Chart> rendered as `id` from each step's
  // data, which its own inline script passes after importing this module.
  readonly draw: (id: string, entry: Entry) => void;
};

export function isChartModule(value: unknown): value is ChartModule<unknown> {
  return typeof value === "object" && value !== null && MODULE in value;
}

// What each chart's inline script hands its module.
export type Entry = {
  steps: unknown[];
  size: { width: number; height: number };
};

// The page defines it before any module script runs.
declare const hinote: HinoteClient;

// When the slide is left the chart goes back to the server's SVG, so it
// grows in again next time and prints whole.
// The page has the data the server rendered with, as JSON, which is the type
// the module's function was written for.
type Define = (data: never) => DomChartDefinition<any>;

function drawFigure(
  figure: HTMLElement,
  id: string,
  entry: Entry,
  define: Define,
): void {
  const svg = figure.querySelector("svg");
  if (!svg) return;
  const definitions = entry.steps.map((data) =>
    // The server rendered the same function with this data.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    define(data as never),
  );
  const options = {
    ...entry.size,
    ariaLabel: svg.getAttribute("aria-label") ?? "",
    ariaDescription: svg.getAttribute("aria-description") ?? undefined,
    idPrefix: id,
    // Measured as the server measured, so the layout matches its SVG.
    measureText,
    renderer: motion(),
  };
  let chart: ReturnType<typeof mountChartRenderer> | undefined;
  let container: HTMLElement | undefined;
  hinote.observe(figure, ({ active, step }) => {
    if (!active) {
      chart?.destroy();
      chart = undefined;
      container?.replaceWith(svg);
      container = undefined;
      return;
    }
    const definition = definitions[step] ?? definitions.at(-1);
    if (!definition) return;
    if (chart) {
      chart.update({ ...options, definition });
      return;
    }
    // An empty container, not the server's SVG, so the chart grows in.
    container = document.createElement("div");
    container.style.cssText = "width:100%;height:100%";
    svg.replaceWith(container);
    chart = mountChartRenderer(container, { ...options, definition });
  });
}

// `export default chartModule(import.meta.url, (rows: Row[]) =>
// defineChart({ ... }))`. The server imports it to draw the chart, and
// <Chart> has the page import the same file to draw it again.
export function chartModule<D>(
  url: string,
  define: (data: D) => DomChartDefinition<any>,
): ChartModule<D> {
  return {
    [MODULE]: true,
    url,
    define,
    draw: (id, entry) => {
      hinote.mount(`[data-hinote-chart="${id}"]`, (figure) =>
        drawFigure(figure, id, entry, define),
      );
    },
  };
}
