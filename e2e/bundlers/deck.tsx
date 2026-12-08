// A short talk with a widget and two charts. Like any deck, it does not know
// who bundles its browser code: the hinote CLI, or a build of its own.
import { bars, Chart } from "@hinotejs/chart";
import { Hinote, Play, Script } from "@hinotejs/core";

import counter from "./counter.client.tsx";
import sales from "./sales.chart.ts";

const q1 = [
  { month: "Jan", sales: 100 },
  { month: "Feb", sales: 120 },
];
const q2 = [
  { month: "Jan", sales: 300 },
  { month: "Feb", sales: 360 },
];

export default new Hinote()
  .slide(<h1>Quarterly sales</h1>)
  .slide(
    <section>
      <Play count={2} class="counter">
        waiting
      </Play>
      <Script module={counter} />
    </section>,
  )
  .slide(
    <section>
      <Chart
        label="Built-in"
        width={800}
        height={400}
        steps={[q1, q2].map((rows) => bars(rows, { x: "month", y: "sales" }))}
      />
      <Chart
        label="Module"
        width={800}
        height={400}
        chart={sales}
        steps={[q1, q2]}
      />
    </section>,
  );
