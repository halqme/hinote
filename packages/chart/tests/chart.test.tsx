import { expect, test } from "bun:test";

import { Hinote, Step } from "@hinotejs/core";
import { fileImports } from "@hinotejs/core/internal";

import described from "../src/described.chart.ts";
import {
  areas,
  bars,
  barY,
  Chart,
  createChartRuntime,
  defineChart,
  dots,
  lines,
  renderChartSvg,
  scaleBand,
  scaleLinear,
} from "../src/index.tsx";
import { measureText } from "../src/measure.ts";
import type { Entry } from "../src/module.ts";
import monthly from "./fixtures/monthly.chart.ts";

async function render(...nodes: (() => unknown)[]) {
  const app = new Hinote();
  for (const node of nodes) app.slide(node as () => never);
  return app.render();
}

const q1 = [
  { month: "Jan", sales: 120 },
  { month: "Feb", sales: 180 },
];
const q2 = [
  ...q1.map((row) => ({ ...row, sales: row.sales * 3 })),
  { month: "Mar", sales: 90 },
];

// Each chart's own script: the module it imports, and the data it hands it.
function entriesIn(html: string): (Entry & { module: string })[] {
  return [
    ...html.matchAll(
      /<script type="module" data-hinote-script="@hinotejs\/chart:hc[0-9a-f]{8}">import chart from ("[^"]*");chart\.draw\("hc[0-9a-f]{8}", (.*?)\);<\/script>/g,
    ),
  ].map(([, module, entry]) => ({
    ...(JSON.parse(entry ?? "{}") as Entry),
    module: JSON.parse(module ?? '""') as string,
  }));
}

// The files the page imports by file URL, which a build has to bundle.
const modulesIn = (html: string) => fileImports(html);

// The scenes the page draws for the first chart on it, one for each step,
// from the module its entry names.
function pageScenes(html: string) {
  const [entry] = entriesIn(html);
  if (!entry) return [];
  const module = [described, monthly].find((m) => m.url === entry.module);
  if (!module) throw new Error(`No module ${entry.module}`);
  const runtime = createChartRuntime();
  const scenes = entry.steps.map((data) =>
    runtime.render(module.define(data as never), entry.size, { measureText }),
  );
  runtime.destroy();
  return scenes;
}

test("draws the chart on the server, enlarged, and has the page load the module that draws it again", async () => {
  const html = await render(() => (
    <Chart
      label="Sales"
      chart={bars(q1, { x: "month", y: "sales" })}
      width={800}
      height={400}
    />
  ));
  expect(html).toMatch(
    /<div class="hinote-chart" data-hinote-chart="hc[0-9a-f]{8}" style="width:800px;height:400px;[^"]*"><svg/,
  );
  // Drawn at 320 x 160 and shown at 800 x 400: labels 2.5 times TanStack's.
  expect(html).toContain('viewBox="0 0 320 160"');
  expect(html).toContain('aria-label="Sales"');
  expect(modulesIn(html)).toEqual([described.url]);
  expect(entriesIn(html).map((entry) => entry.module)).toEqual([described.url]);
  expect(pageScenes(html)).toHaveLength(1);
});

// The server draws the last chart: what the slide shows with every step out,
// as in a printout, a snapshot, or a page without scripts.
test("reserves a step for each chart after the first, numbered with the slide's own", async () => {
  const html = await render(() => (
    <section>
      <Step>Before</Step>
      <Chart
        label="Sales"
        steps={[
          bars(q1, { x: "month", y: "sales" }),
          bars(q2, { x: "month", y: "sales" }),
        ]}
      />
      <Step>After</Step>
    </section>
  ));
  expect(html).toContain('<div data-hinote-step="1">Before</div>');
  expect(html).toContain('data-hinote-play="2-2"');
  expect(html).toContain('<div data-hinote-step="3">After</div>');
  expect(html).toContain(">Mar<");
});

// So a step moves the marks against axes that hold still.
test("gives described steps the same axes, spanning every step", async () => {
  const html = await render(() => (
    <Chart
      label="Sales"
      steps={[q1, q2].map((rows) => bars(rows, { x: "month", y: "sales" }))}
    />
  ));
  const [first, second] = pageScenes(html);
  expect(first?.scales.y?.domain).toEqual(second?.scales.y?.domain ?? []);
  expect(Number(first?.scales.y?.domain[1])).toBeGreaterThanOrEqual(540);
  expect(first?.scales.x?.domain).toEqual(["Jan", "Feb", "Mar"]);
});

test("draws a chart module's last step on the server, and hands the page its module and each step's data", async () => {
  const html = await render(() => (
    <Chart label="Sales" chart={monthly} steps={[q1, q2]} />
  ));
  expect(html).toMatch(/<svg[\s\S]*>Mar<[\s\S]*<\/svg>/);
  expect(html).toContain('data-hinote-play="1-1"');
  expect(modulesIn(html)).toEqual([monthly.url]);
  expect(entriesIn(html)).toEqual([
    expect.objectContaining({ module: monthly.url, steps: [q1, q2] }),
  ]);
});

// Nothing moves when the page takes the chart over from the server's SVG.
test("the page lays out each kind of chart exactly as the server drew it", async () => {
  for (const node of [
    () => <Chart label="Sales" chart={monthly} steps={[q1, q2]} />,
    () => (
      <Chart
        label="Sales"
        steps={[q1, q2].map((rows) => bars(rows, { x: "month", y: "sales" }))}
      />
    ),
  ]) {
    const html = await render(node);
    const id = /data-hinote-chart="(hc[0-9a-f]{8})"/.exec(html)?.[1] ?? "";
    const server = /<svg[\s\S]*?<\/svg>/.exec(html)?.[0];
    const page = pageScenes(html).at(-1);
    expect(page).toBeDefined();
    if (page)
      expect(renderChartSvg(page, { ariaLabel: "Sales", idPrefix: id })).toBe(
        server ?? "",
      );
  }
});

// In a server of your own, which bundles the module itself and names the
// bundle in the deck's import map.
test("a served page imports the chart module through the deck's import map, and is refused without it", async () => {
  const deck = () =>
    new Hinote().slide(() => <Chart label="Sales" chart={monthly} data={q1} />);
  const unbundled = deck();
  let error: unknown;
  unbundled.onError((err, c) => {
    error = err;
    return c.text("failed", 500);
  });
  expect((await unbundled.request("/1")).status).toBe(500);
  expect(error).toMatchObject({ code: "script-unbundled" });

  const bundled = deck();
  bundled.importMap = { [monthly.url]: "/assets/monthly.chart.js" };
  const page = await bundled.request("/1");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain(
    `<script type="importmap">${JSON.stringify({ imports: { [monthly.url]: "/assets/monthly.chart.js" } })}</script>`,
  );
  expect(entriesIn(html)[0]?.module).toBe(monthly.url);
});

test("asks for a chart from defineChart in a chart module, which the page can load too", async () => {
  const chart = defineChart({
    marks: [barY([{ id: "a", k: "Raw", v: 3 }], { x: "k", y: "v", key: "id" })],
    scales: { x: { scale: scaleBand }, y: { scale: scaleLinear } },
  });
  await expect(
    render(() => <Chart label="Raw" chart={chart as never} />),
  ).rejects.toMatchObject({
    name: "HinoteError",
    code: "chart",
    hint: expect.stringContaining("chartModule(import.meta.url"),
  });
});

test("animate={false} leaves the SVG and adds no script", async () => {
  const html = await render(() => (
    <Chart
      label="Squares"
      chart={lines(
        [
          { x: 1, y: 1 },
          { x: 2, y: 4 },
        ],
        { x: "x", y: "y" },
      )}
      animate={false}
    />
  ));
  expect(html).toContain("<svg");
  expect(modulesIn(html)).toEqual([]);
  expect(entriesIn(html)).toEqual([]);
});

test("gives each chart its own ids, the same on every render", async () => {
  const deck = () =>
    render(
      () => <Chart label="A" chart={bars(q1, { x: "month", y: "sales" })} />,
      () => <Chart label="B" chart={bars(q2, { x: "month", y: "sales" })} />,
    );
  const first = await deck();
  const ids = [...first.matchAll(/data-hinote-chart="(hc[0-9a-f]+)"/g)].map(
    (m) => m[1],
  );
  expect(ids).toHaveLength(2);
  expect(ids[0]).not.toBe(ids[1]);
  expect(await deck()).toBe(first);
});

// hinote reports it by name, like its own errors.
test("rejects a chart with no label, nothing to draw, or a bad size as HinoteError", async () => {
  const chart = bars(q1, { x: "month", y: "sales" });
  for (const node of [
    () => <Chart label="" chart={chart} />,
    () => <Chart label="x" steps={[] as never} />,
    () => <Chart label="x" chart={monthly} data={undefined as never} />,
    () => <Chart label="x" chart={chart} width={0} />,
    () => <Chart label="x" chart={chart} scale={-1} />,
  ])
    await expect(render(node)).rejects.toMatchObject({
      name: "HinoteError",
      code: "chart",
    });
});

test("draws each kind of described chart, with series in colors", async () => {
  const rows = ["Jan", "Feb"].flatMap((month, i) =>
    ["A", "B"].map((team, j) => ({ month, team, sales: 10 + i * 5 + j * 3 })),
  );
  const options = { x: "month", y: "sales", color: "team" } as const;
  for (const chart of [
    bars(rows, options),
    bars(rows, { ...options, stack: true }),
    lines(rows, options),
    areas(rows, options),
    dots(rows, options),
  ]) {
    const html = await render(() => <Chart label="Teams" chart={chart} />);
    expect(html).toContain("var(--ts-chart-2");
  }
});
