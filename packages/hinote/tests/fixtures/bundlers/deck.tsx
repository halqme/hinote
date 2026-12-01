// One deck, bundled two ways: by the hinote CLI, which bundles the files it
// names by URL, or by a bundler of your own, which passes each bundle's URL.
import { bars, Chart } from "@hinote/chart";
import { Hinote, Script } from "@hinote/core";

import sales from "./sales.chart.ts";

// The URLs of the bundles, when a bundler other than the CLI made them.
export type Bundled = { counter: string; described: string; sales: string };

const q1 = [
  { month: "Jan", sales: 100 },
  { month: "Feb", sales: 120 },
];
const q2 = [
  { month: "Jan", sales: 300 },
  { month: "Feb", sales: 360 },
];

export function makeDeck(bundled?: Bundled) {
  return new Hinote()
    .slide(<h1>Start</h1>)
    .slide(
      <section>
        <p class="counter">waiting</p>
        <Script
          src={
            bundled?.counter ?? new URL("./counter.client.ts", import.meta.url)
          }
        />
      </section>,
    )
    .slide(
      <section>
        <Chart
          label="Built-in"
          width={800}
          height={400}
          src={bundled?.described}
          steps={[q1, q2].map((rows) => bars(rows, { x: "month", y: "sales" }))}
        />
        <Chart
          label="Module"
          width={800}
          height={400}
          src={bundled?.sales}
          chart={sales}
          steps={[q1, q2]}
        />
      </section>,
    );
}

export default makeDeck();
