// A chart module: a file that both the server and the page import, which
// defines a chart from its data. The server draws it as SVG; in the page,
// where <Chart> has the same file bundled as a <Script>, TanStack's host
// draws it again from the same data, grows it in, and moves it at each step.
import type { HinoteClient } from "@hinote/types";
import type { DomChartDefinition } from "@tanstack/charts";
import { motion } from "@tanstack/charts/motion";
import { mountChartRenderer } from "@tanstack/charts/renderer";

import { measureText } from "./measure.ts";

const MODULE = Symbol.for("hinote-chart-module");

export type ChartModule<D> = {
  readonly [MODULE]: true;
  // The module's own URL, as import.meta.url gives it on either side.
  readonly url: string;
  readonly define: (data: D) => DomChartDefinition<any>;
};

export function isChartModule(value: unknown): value is ChartModule<unknown> {
  return typeof value === "object" && value !== null && MODULE in value;
}

// What each chart's own inline script hands the page.
export type Entry = {
  // The URL of the module that defines it.
  module: string;
  steps: unknown[];
  size: { width: number; height: number };
};

declare global {
  // oxlint-disable-next-line no-var
  var hinoteCharts: Map<string, Entry> | undefined;
}

// The page defines it before any script it bundles runs.
declare const hinote: HinoteClient | undefined;

// A chart's entry and its module may run in either order.
function entryOf(id: string): Promise<Entry> {
  const entry = globalThis.hinoteCharts?.get(id);
  if (entry) return Promise.resolve(entry);
  return new Promise((resolve) => {
    const listen = (event: Event) => {
      const found = globalThis.hinoteCharts?.get(id);
      if (!(event instanceof CustomEvent) || event.detail !== id || !found)
        return;
      removeEventListener("hinote-chart", listen);
      resolve(found);
    };
    addEventListener("hinote-chart", listen);
  });
}

// When the slide is left the chart goes back to the server's SVG, so it
// grows in again next time and prints whole.
// The page has the data the server rendered with, as JSON, which is the type
// the module's function was written for.
type Define = (data: never) => DomChartDefinition<any>;

function draw(
  figure: HTMLElement,
  id: string,
  entry: Entry,
  define: Define,
  page: HinoteClient,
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
  page.observe(figure, ({ active, step }) => {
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

// In the page, draws every chart whose entry names this module.
function watch(url: string, define: Define, page: HinoteClient): void {
  page.mount("[data-hinote-chart]", (figure) => {
    const id = figure.dataset.hinoteChart;
    if (!id) return;
    void entryOf(id).then((entry) => {
      if (new URL(entry.module, location.href).href === url)
        draw(figure, id, entry, define, page);
    });
  });
}

// `export default chartModule(import.meta.url, (rows: Row[]) =>
// defineChart({ ... }))`. import.meta.url names the file on the server and
// in the page alike, which is how the page finds the charts it draws.
export function chartModule<D>(
  url: string,
  define: (data: D) => DomChartDefinition<any>,
): ChartModule<D> {
  if (typeof document !== "undefined" && typeof hinote !== "undefined")
    watch(url, define, hinote);
  return { [MODULE]: true, url, define };
}
