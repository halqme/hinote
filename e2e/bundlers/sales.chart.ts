// A chart module: the server imports it to draw, and the page imports it,
// bundled by whichever bundler built the deck's scripts, to draw again.
import {
  barY,
  chartModule,
  defineChart,
  scaleBand,
  scaleLinear,
} from "@hinotejs/chart";

export type Sale = { month: string; sales: number };

export default chartModule(import.meta.url, (rows: readonly Sale[]) =>
  defineChart({
    marks: [barY(rows, { x: "month", y: "sales", key: "month" })],
    scales: {
      x: { scale: scaleBand },
      y: { scale: scaleLinear().domain([0, 400]) },
    },
  }),
);
