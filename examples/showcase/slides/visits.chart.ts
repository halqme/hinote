// The chart the bars slide steps through. The server draws it, and the page
// loads this same file to draw it again and move it at each step.
import {
  barY,
  chartModule,
  defineChart,
  scaleBand,
  scaleLinear,
} from "@hinotejs/chart";

export type Visits = { month: string; visits: number };

export default chartModule(import.meta.url, (rows: readonly Visits[]) =>
  defineChart({
    marks: [barY(rows, { x: "month", y: "visits", key: "month" })],
    scales: {
      x: { scale: scaleBand().padding(0.2) },
      y: {
        scale: scaleLinear().domain([0, 350]).nice(),
        grid: true,
        axis: { label: "Visits (sample data)" },
      },
    },
  }),
);
