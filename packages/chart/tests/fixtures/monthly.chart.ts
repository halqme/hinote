// A chart module, as a deck writes one: the server and the page both import it.
import {
  barY,
  chartModule,
  defineChart,
  scaleBand,
  scaleLinear,
} from "../../src/index.tsx";

export type Sale = { month: string; sales: number };

export default chartModule(import.meta.url, (rows: readonly Sale[]) =>
  defineChart({
    marks: [barY(rows, { x: "month", y: "sales", key: "month" })],
    scales: {
      x: { scale: scaleBand },
      y: { scale: scaleLinear().domain([0, 600]) },
    },
  }),
);
